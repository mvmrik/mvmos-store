"""Isolated contracts; no live accounts, library, system DB or network needed.

Run: venv/bin/python apps/mvmplayer/tests/test_api.py
"""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import types
import unittest
from unittest.mock import patch, AsyncMock

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from fastapi.testclient import TestClient

SOURCE=Path(__file__).resolve().parents[1]
FIXTURE=(SOURCE/'tests/fixtures/sample.webm').read_bytes()


def build():
    temp=tempfile.TemporaryDirectory(prefix='mvmplayer-tests-');root=Path(temp.name)
    shutil.copytree(SOURCE,root,dirs_exist_ok=True,ignore=shutil.ignore_patterns('uploads','*.db*','__pycache__'))
    people={uid:dict(id=uid,language='en') for uid in ('a','b')}
    def desktop(request: Request):
        if request.cookies.get('session')!='admin':raise HTTPException(401,'login')
        return dict(token='admin',effective_user='root')
    sys.modules['backend.auth']=types.SimpleNamespace(get_current_session=desktop)
    sys.modules['backend.apphub']=types.SimpleNamespace(get_pub_session=lambda token:people.get(token),is_app_public=lambda _:True,valid_languages=lambda:set(['bg','de','en','es','fr','ja','pt-BR','ru','zh-CN']))
    spec=importlib.util.spec_from_file_location('app_public_mvmplayer',root/'api.py');mod=importlib.util.module_from_spec(spec);sys.modules[spec.name]=mod;spec.loader.exec_module(mod)
    app=FastAPI();app.include_router(mod.router,prefix='/pub/mvmplayer');app.include_router(mod.desktop_router,prefix='/api/apps/mvmplayer')
    @app.get('/preview')
    def preview(desktop: bool=False):
        html=(root/'public/index.html').read_text().replace('<script src="/i18n/i18n.js"></script>','<script>window.asset=x=>x;</script>')
        html=html.replace("window.MvmPlayer.mount(document.getElementById('mvmplayer-root'),{onNeedLogin(){location.replace('/pub/apphub/?return='+encodeURIComponent(location.href))}})","window.testPlayer=window.MvmPlayer.mount(document.getElementById('mvmplayer-root'),{desktop:"+str(desktop).lower()+"})")
        return HTMLResponse(html)
    @app.put('/test-only/catalogue')
    def mock_catalogue():
        async def fetch(url,params=None,image=False):
            if image:
                import base64
                return base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==')
            if url.endswith('/search/shows'):return [dict(show=dict(id=123,name='Example Series',url='https://www.tvmaze.com/shows/123/example',image=dict(original='https://static.tvmaze.com/uploads/images/original_untouched/1/1.jpg'),genres=['Drama'],premiered='2020-01-01',summary='<p>A series description.</p>'))]
            if url.endswith('/episodebynumber'):return dict(season=params['season'],number=params['number'],name=f"Episode {params['number']}",summary=f"<p>Story {params['number']}</p>",airdate='2020-02-05',url='https://www.tvmaze.com/episodes/123/example')
            if url.endswith('/seasons'):return [dict(number=n,episodeOrder=10) for n in range(1,6)]
            if url.endswith('/episodes'):return [dict(id=200+s*10+e,season=s,number=e,name=f'Episode {e}',summary=f'Story {e}',airdate='2020-01-01') for s in range(1,6) for e in range(1,11)]
            return dict(query=dict(pages=[dict(title='Example Movie (2024 film)',index=1,extract='A movie description.',fullurl='https://en.wikipedia.org/wiki/Example',thumbnail={})]))
        mod.catalogue.fetch=fetch
        return dict(ok=True)
    @app.put('/test-only/language')
    def set_language(language: str):
        people['a']['language']=language
        return dict(ok=True)
    app.mount('/apps/mvmplayer',StaticFiles(directory=root/'public'))
    return app,mod,people,temp


class PlayerTests(unittest.TestCase):
    def setUp(self):
        self.app,self.mod,self.people,self.temp=build();self.c=TestClient(self.app);self.c.cookies.set('session','admin')
        self.guard=patch('subprocess.Popen',side_effect=AssertionError('No external processes allowed'));self.guard.start();self.addCleanup(self.guard.stop)
    def tearDown(self):self.c.close();self.temp.cleanup()
    def admin(self,method,path,**kw):return self.c.request(method,'/api/apps/mvmplayer'+path,**kw)
    def pub(self,method,path,user='a',**kw):return self.c.request(method,'/pub/mvmplayer'+path,headers={'X-Pub-Token':user,**kw.pop('headers',{})},**kw)
    def upload(self,name='Example.Series/Season 02/Example.Series.S02E05.webm',data=FIXTURE):
        start=self.admin('POST','/uploads',json={'filename':name,'bytes':len(data)});self.assertEqual(start.status_code,200,start.text);uid=start.json()['id']
        r=self.admin('PUT','/uploads/'+uid+'?offset=0',content=data);self.assertEqual(r.status_code,200,r.text)
        r=self.admin('POST','/uploads/'+uid+'/finish');self.assertEqual(r.status_code,200,r.text)
        return r.json()['id']
    def items(self,user='a'):return self.pub('GET','/library',user).json()['items']
    def test_library_scan_sidecars_ranges_and_removal_leave_originals(self):
        folder=Path(self.temp.name)/'source-videos';folder.mkdir()
        video=folder/'Example.Movie.2024.webm';video.write_bytes(FIXTURE)
        sub=folder/'Example.Movie.2024.en.srt';sub.write_text('1\n00:00:00,000 --> 00:00:02,000\nHello\n')
        def resolve(session,path,**kwargs):
            self.assertEqual(session['effective_user'],'root');return str(folder)
        def files(*args):
            return [dict(rel=f.name,size=f.stat().st_size,mtime=f.stat().st_mtime) for f in folder.iterdir()]
        fp=types.SimpleNamespace(resolve_server_path=resolve,folder_files=files,
            open_server_file=lambda owner,root,rel:(open(Path(root)/rel,'rb'),(Path(root)/rel).stat().st_size))
        with patch.object(self.mod,'fp',return_value=fp),patch.object(self.mod,'scan_in_background'):
            source=self.admin('POST','/sources',json=dict(path=str(folder),name='Movies')).json()['id']
            self.mod.scan_source(source)
            items=self.items();self.assertEqual(len(items),1);item=items[0]
            self.assertEqual(len(item['subtitles']),1)
            ticket=self.pub('POST','/media/'+item['id']+'/ticket').json()['ticket']
            response=self.c.get('/pub/mvmplayer/stream/'+item['id']+'?ticket='+ticket,headers={'Range':'bytes=0-9'})
            self.assertEqual(response.status_code,206);self.assertEqual(response.content,FIXTURE[:10])
            self.assertEqual(self.admin('DELETE','/media/'+item['id']).status_code,409)
            self.assertEqual(self.admin('DELETE','/sources/'+source).status_code,200)
            self.assertEqual(self.items(),[]);self.assertTrue(video.exists());self.assertTrue(sub.exists())

    def test_embedded_mp4_webvtt_cues_preserve_timing(self):
        import io
        import struct
        spec=importlib.util.spec_from_file_location('subtitle_reader',SOURCE/'premium/subtitles.py')
        reader=importlib.util.module_from_spec(spec);spec.loader.exec_module(reader)
        def box(kind,data):return struct.pack('>I4s',len(data)+8,kind)+data
        def integer(*values):return struct.pack('>'+'I'*len(values),*values)
        sample=box(b'vttc',box(b'payl',b'Hello from a text track'))
        ftyp=box(b'ftyp',b'isom'+integer(0))
        mdat=box(b'mdat',sample)
        tables=box(b'stsd',integer(0,1)+box(b'wvtt',b''))
        tables+=box(b'stsz',integer(0,0,1,len(sample)))
        tables+=box(b'stsc',integer(0,1,1,1,1))
        tables+=box(b'stts',integer(0,1,1,2000))
        tables+=box(b'stco',integer(0,1,len(ftyp)+8))
        mdhd=box(b'mdhd',integer(0,0,0,1000,2000)+struct.pack('>HH',0,0))
        hdlr=box(b'hdlr',integer(0,0)+b'subt'+b'\0'*12)
        track=box(b'trak',box(b'mdia',mdhd+hdlr+box(b'minf',box(b'stbl',tables))))
        video=ftyp+mdat+box(b'moov',track)
        tracks=reader.container_tracks(io.BytesIO(video),1)
        self.assertEqual(tracks[0]['codec'],'wvtt')
        self.assertEqual(tracks[0]['cues'],[(0,2000,'Hello from a text track')])

    def test_translation_gate_quote_jobs_ownership_and_refund(self):
        mid=self.upload('Example.webm')
        subtitle=self.admin('POST','/media/'+mid+'/subtitles?language=en',content=b'1\n00:00:00,000 --> 00:00:02,000\nHello\n').json()['id']
        self.assertEqual(self.pub('POST','/media/'+mid+'/translate/quote',json=dict(source='db:'+subtitle,language='bg')).status_code,403)
        spec=importlib.util.spec_from_file_location('test_player_premium',SOURCE/'premium/backend.py')
        premium=importlib.util.module_from_spec(spec);spec.loader.exec_module(premium)
        premium._base=lambda:self.mod
        charges=[];refunds=[]
        def credit_api(app, method, *args, units=1):
            self.assertEqual(app, 'mvmai')
            if method == 'credit_quote':
                return {'price': 3, 'total': 3 * units, 'balance': 99}
            if method == 'credit_charge':
                charges.append(units)
                return 3 * units
            if method == 'credit_refund':
                refunds.append(args)
            elif method != 'credit_check':
                self.fail(method)
        hub=types.SimpleNamespace(call_app_api=credit_api)
        premium._hub=lambda:hub
        class Immediate:
            def __init__(self,target,args,**kwargs):self.target,self.args=target,args
            def start(self):self.target(*self.args)
        with patch.object(self.mod,'premium',return_value=premium),patch.object(self.mod,'translation_available',return_value=True),patch.object(premium,'_ask',return_value=lambda prompt:'1| Здравей'),patch.object(premium.threading,'Thread',Immediate):
            body=dict(source='db:'+subtitle,language='bg')
            quote=self.pub('POST','/media/'+mid+'/translate/quote',json=body).json()
            self.assertEqual(quote['total'],3)
            job=self.pub('POST','/media/'+mid+'/translate',json=body).json()['id']
            self.assertEqual(self.pub('GET','/translate/'+job).json()['status'],'done')
            self.assertEqual(self.pub('GET','/translate/'+job,user='b').status_code,404)
            self.assertEqual(len(charges),1);self.assertEqual(refunds,[])
            with patch.object(premium,'_ask',return_value=lambda prompt:'wrong reply'):
                failed=self.pub('POST','/media/'+mid+'/translate',json=body).json()['id']
            self.assertEqual(self.pub('GET','/translate/'+failed).json()['status'],'failed')
            self.assertEqual(len(refunds),1);self.assertEqual(refunds[0][2],3)

    def test_translation_can_strip_annotations_before_counting_and_translating(self):
        mid = self.upload('Example.webm')
        endpoint = '/media/' + mid
        dialogue = "[Alex] Hello (again)!\n- [sighs]\n- I'm here.\n♪ Keep singing ♪"
        notes = "[indistinct\nnoises]"
        srt = ''.join(
            f'{i + 1}\n00:00:{i:02d},000 --> 00:00:{i:02d},500\n{text}\n\n'
            for i, text in enumerate([notes, dialogue, 'Bye.'] + ['［music］'] * 38)
        )
        subtitle = self.admin('POST', endpoint + '/subtitles?language=en', content=srt.encode()).json()['id']
        original = self.pub('GET', endpoint + '/subtitles/' + subtitle).text
        spec = importlib.util.spec_from_file_location('test_player_premium_notes', SOURCE / 'premium/backend.py')
        premium = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(premium)
        premium._base = lambda: self.mod
        charges = []
        prompts = []

        def credit_api(app, method, *args, units=1):
            if method == 'credit_quote':
                return {'price': 2, 'balance': 99}
            if method == 'credit_charge':
                charges.append(units)
                return 2 * units

        def echo_numbered_cues(prompt):
            prompts.append(prompt)
            return '\n'.join(line for line in prompt.splitlines() if premium.S._LINE.match(line))

        premium._hub = lambda: types.SimpleNamespace(call_app_api=credit_api)
        with patch.object(self.mod, 'premium', return_value=premium), \
                patch.object(self.mod, 'translation_available', return_value=True), \
                patch.object(premium, '_ask', return_value=echo_numbered_cues), \
                patch.object(premium.threading, 'Thread', side_effect=lambda target, args, **kw:
                             types.SimpleNamespace(start=lambda: target(*args))):
            body = {'source': 'db:' + subtitle, 'language': 'bg'}
            for strip, cue_count, segments in ((False, 41, 2), (True, 2, 1)):
                body['strip_annotations'] = strip
                q = self.pub('POST', endpoint + '/translate/quote', json=body).json()
                self.assertEqual((q['cues'], q['segments'], q['total']), (cue_count, segments, 2 * segments))
                job = self.pub('POST', endpoint + '/translate', json=body).json()['id']
                result = self.pub('GET', '/translate/' + job).json()
                self.assertEqual(result['status'], 'done')
                self.assertEqual(charges[-1], segments)
                translated = self.pub('GET', endpoint + '/subtitles/' + result['subtitle_id']).content
                if strip:
                    self.assertIn('Never mark the gender', prompts[-1])
                    self.assertIn('Do not copy these labels: 1: Alex', prompts[-1])
                    self.assertNotIn('[sighs]', prompts[-1])
                    self.assertEqual(premium.S.parse_file(translated), [
                        (1000, 2000, "Hello (again)!\n- I'm here.\n♪ Keep singing ♪"),
                        (2000, 2500, 'Bye.'),
                    ])
                else:
                    self.assertIn(dialogue, translated.decode())

            notes_track = self.pub('POST', endpoint + '/translate/cues', json={
                'number': 1, 'language': 'en', 'cues': [[0, 1, notes]]
            }).json()['id']
            body['source'] = notes_track
            for route in ('/translate/quote', '/translate'):
                r = self.pub('POST', endpoint + route, json=body)
                self.assertEqual((r.status_code, r.json()['detail']), (400, 'aiAnnotationsOnly'))
            self.assertEqual(charges, [2, 1])
            self.assertEqual(len(prompts), 3)
        self.assertEqual(self.pub('GET', endpoint + '/subtitles/' + subtitle).text, original)

    def test_translation_looks_up_the_production_once_and_reuses_the_notes(self):
        first = self.upload('Example.webm')
        second = self.upload('Example.webm')
        with self.mod.db() as c:
            c.execute("UPDATE media SET series='The Chosen',season=2,episode=8,year='2019',title='Homecoming' WHERE id IN (?,?)", (first, second))
        srt = '1\n00:00:01,000 --> 00:00:02,000\nHello.\n\n'
        spec = importlib.util.spec_from_file_location('test_player_premium_context', SOURCE / 'premium/backend.py')
        premium = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(premium)
        premium._base = lambda: self.mod
        asked = []
        notes = 'Set in first-century Galilee. Characters: Simon Peter - male, fisherman. Terms: Rabbi.'

        def api(app, method, *args, units=1, web=False):
            if method == 'credit_quote':
                return {'price': 1, 'balance': 9}
            if method == 'credit_charge':
                return units
            if method == 'ask':
                asked.append((args[1], web))
                return {'text': notes}

        premium._hub = lambda: types.SimpleNamespace(call_app_api=api)
        with self.mod.db() as c:
            key, about, hints = premium._about(self.mod.media(c, first), None)
        self.assertEqual((key, about), ('series:the chosen|2019', 'The Chosen (TV series), season 2, episode 8, episode title "Homecoming"'))
        self.assertEqual(premium._context('u', None, key, about, hints), notes)
        self.assertEqual(premium._context('u', None, key, about, hints), notes)
        self.assertEqual(len(asked), 1)
        self.assertTrue(asked[0][1])
        self.assertIn('The Chosen (TV series)', asked[0][0])
        prompt = premium.S.build_prompt([(0, 1, 'Hello.')], {}, [0], 'Bulgarian', None, notes, about)
        card = 'Set in Galilee.\nCharacters:\nSimon Peter - male, fisherman.\nMary - female.\nTerms: Rabbi.\nTone: warm.'
        named = premium.S.build_prompt([(0, 1, 'Simon, come.')], {}, [0], 'Bulgarian', None, card, about)
        self.assertIn('Simon Peter - male', named)
        self.assertNotIn('Mary', named)
        self.assertNotIn('Galilee', named)
        self.assertNotIn('Rabbi', named)
        self.assertNotIn('Characters named below', premium.S.build_prompt([(0, 1, 'Hello.')], {}, [0], 'Bulgarian', None, card, about))
        self.assertIn('These subtitles are from: ' + about, prompt)
        self.assertIn('Never mark the gender', prompt)
        premium._hub = lambda: types.SimpleNamespace(call_app_api=lambda *a, **k: {'text': 'UNKNOWN'})
        self.assertEqual(premium._context('u', None, 'film:x|', 'X', ''), '')
        premium._hub = lambda: types.SimpleNamespace(call_app_api=lambda *a, **k: 1 / 0)
        self.assertEqual(premium._context('u', None, 'film:x|', 'X', ''), '')

    def test_subtitle_reading_time_preserves_order_and_handles_overlaps(self):
        spec = importlib.util.spec_from_file_location('subtitle_reader', SOURCE / 'premium/subtitles.py')
        reader = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(reader)
        long_line = 'Тази реплика е прекалено дълга, за да се прочете за половин секунда.'
        cues = [
            (12000, 12500, long_line),
            (0, 500, long_line),
            (3500, 3900, 'Да.'),
            (1000, 1900, long_line),
            (1700, 2000, long_line),
            (5000, 5500, long_line),
            (5000, 5200, long_line),
        ]
        result = reader.extend_reading_time(cues)
        self.assertEqual([(a, b) for a, b, _ in result], [
            (12000, 13300), (0, 1000), (3500, 3900), (1000, 1900),
            (1700, 2800), (5000, 5500), (5000, 5200),
        ])
        self.assertEqual([text for _, _, text in result], [text for _, _, text in cues])

    def test_interrupted_translation_continues_and_charges_only_the_rest(self):
        mid=self.upload('Example.webm')
        srt=''.join('%d\n00:00:%02d,000 --> 00:00:%02d,500\nLine %d\n\n'%(n,n%60,n%60,n) for n in range(1,91))
        subtitle=self.admin('POST','/media/'+mid+'/subtitles?language=en',content=srt.encode()).json()['id']
        spec=importlib.util.spec_from_file_location('test_player_premium_resume',SOURCE/'premium/backend.py')
        premium=importlib.util.module_from_spec(spec);spec.loader.exec_module(premium)
        premium._base=lambda:self.mod
        charges=[];refunds=[]
        def credit_api(app, method, *args, units=1):
            self.assertEqual(app, 'mvmai')
            if method == 'credit_quote':
                return {'price': 2, 'total': 2 * units, 'balance': 99}
            if method == 'credit_charge':
                charges.append(units)
                return 2 * units
            if method == 'credit_refund':
                refunds.append(args)
            elif method != 'credit_check':
                self.fail(method)
        hub=types.SimpleNamespace(call_app_api=credit_api)
        premium._hub=lambda:hub
        class Immediate:
            def __init__(self,target,args,**kwargs):self.target,self.args=target,args
            def start(self):self.target(*self.args)
        calls=[]
        def answer(prompt):
            lines=[l for l in prompt.split('\n') if l[:1].isdigit() and '|' in l and '=>' not in l]
            calls.append(len(lines))
            if len(calls)==3:raise RuntimeError('network')
            return '\n'.join(l.split('|')[0]+'| T'+l.split('|')[1] for l in lines)
        body=dict(source='db:'+subtitle,language='bg')
        with patch.object(self.mod,'premium',return_value=premium),patch.object(self.mod,'translation_available',return_value=True),patch.object(premium,'_ask',return_value=answer),patch.object(premium.threading,'Thread',Immediate):
            self.assertEqual(self.pub('POST','/media/'+mid+'/translate/quote',json=body).json()['segments'],3)
            failed=self.pub('POST','/media/'+mid+'/translate',json=body).json()['id']
            self.assertEqual(self.pub('GET','/translate/'+failed).json()['status'],'failed')
            self.assertEqual(charges,[3]);self.assertEqual(refunds[-1][2],2)
            quote=self.pub('POST','/media/'+mid+'/translate/quote',json=body).json()
            self.assertEqual((quote['segments'],quote['resumed'],quote['total']),(1,2,2))
            before=len(calls)
            job=self.pub('POST','/media/'+mid+'/translate',json=body).json()['id']
            self.assertEqual(self.pub('GET','/translate/'+job).json()['status'],'done')
            self.assertEqual(charges,[3,1]);self.assertEqual(len(calls)-before,1)

    def test_simkl_series_seasons_marks_and_watchlist(self):
        self.key='A'*32;self.mod.simkl.resolver=lambda uid:self.key;self.mod.simkl.save_token('a','T'*20,'A'*32)
        sent=[]
        watched=[[1,1]]
        def call(creds,method,path,params=None,body=None,auth=False):
            if path=='/tv/8':return dict(title='Saved Series',ids=dict(simkl=8))
            if path=='/tv/episodes/8':return []
            if path=='/tv/7':return dict(title='Example Series',year=2020,ids=dict(simkl=7,slug='example-series'),poster='ab/abc',overview='Story',genres=['Drama'],status='ended')
            if path=='/tv/episodes/7':return [dict(season=1,episode=n,title='E%d'%n,aired=True,date='2020-01-0%d'%n) for n in (1,2)]+[dict(season=2,episode=1,title='F',aired=False,date='2099-01-01')]
            if path=='/sync/all-items/shows':return dict(shows=[dict(status='watching',watched_episodes_count=len(watched),total_episodes_count=3,show=dict(title='Example Series',ids=dict(simkl=7)),seasons=[dict(number=1,episodes=[dict(number=e) for _,e in watched])]),
                dict(status='plantowatch',watched_episodes_count=0,total_episodes_count=0,added_to_watchlist_at='2025-01-01',show=dict(title='Saved Series',ids=dict(simkl=8)))])
            if path=='/sync/history':
                sent.append(('add',body));[watched.append([a['number'],e['number']]) for a in body['shows'][0]['seasons'] for e in a['episodes'] if a['number']==1 and [1,e['number']] not in watched];return dict(added=dict(episodes=1))
            if path=='/sync/all-items/movies/completed':return dict(movies=[])
            if path=='/sync/history/remove':sent.append(('remove',body));return dict(deleted=dict(episodes=1))
            raise AssertionError(path)
        with patch.object(self.mod.simkl,'call',call):
            h=self.pub('GET','/simkl/history').json()
            self.assertEqual([x['title'] for x in h['plan']],['Saved Series']);self.assertEqual([x['title'] for x in h['shows']],['Example Series'])
            d=self.pub('GET','/simkl/show/7').json()
            self.assertEqual([(x['number'],len(x['episodes'])) for x in d['seasons']],[(1,2),(2,1)])
            self.assertEqual([e['watched'] for e in d['seasons'][0]['episodes']],[True,False]);self.assertEqual(d['status'],'watching')
            r=self.pub('POST','/simkl/show/7/watched',json=dict(watched=True,season=1,episode=2));self.assertEqual(r.status_code,200,r.text)
            self.assertEqual(sent[-1],('add',dict(shows=[dict(ids=dict(simkl=7),seasons=[dict(number=1,episodes=[dict(number=2,watched_at=sent[-1][1]['shows'][0]['seasons'][0]['episodes'][0]['watched_at'])])])])))
            self.assertTrue(all(e['watched'] for e in r.json()['seasons'][0]['episodes']))
            r=self.pub('POST','/simkl/show/7/watched',json=dict(watched=True));self.assertEqual([[a['number'],[e['number'] for e in a['episodes']]] for a in sent[-1][1]['shows'][0]['seasons']],[[1,[1,2]]])
            r=self.pub('POST','/simkl/show/7/watched',json=dict(watched=False,season=1));self.assertEqual(sent[-1][0],'remove')
            self.assertEqual(self.pub('POST','/simkl/show/7/plan',json=dict(on=False)).status_code,400)
            self.assertEqual(self.pub('POST','/simkl/show/8/plan',json=dict(on=True)).status_code,400)
        self.assertEqual(self.pub('GET','/simkl/show/7',user='b').status_code,403)
        self.key='B'*32;self.assertEqual(self.mod.simkl.credentials('a')['token'],'')
    def test_authentication_and_admin_separation(self):
        mid=self.upload()
        self.assertEqual(self.pub('GET','/library','invalid').status_code,401)
        self.c.cookies.clear()
        self.assertEqual(self.admin('GET','/admin').status_code,401)
        self.assertEqual(self.admin('DELETE','/media/'+mid).status_code,401)
        self.assertEqual(self.pub('GET','/library').status_code,200)
        self.assertEqual(self.pub('POST','/uploads',json={}).status_code,404)
    def test_recognition_folders_and_years(self):
        f=self.mod.recognize
        self.assertEqual(f('Example.Series/Season 02/Example.Series.S02E05.The.Arrival.1080p.webm'),dict(kind='episode',title='The Arrival',series='Example Series',season=2,episode=5,year=''))
        self.assertEqual(f('Example Series/Season 02/S02E05.webm')['series'],'Example Series')
        self.assertEqual(f('Example/Season 02/05 - The Arrival.webm')['episode'],5)
        self.assertEqual(f('Movie.Name.2024.1080p.mp4')['year'],'2024')
        self.assertEqual(f('My lesson.webm')['kind'],'video')
        self.assertEqual(f('Example.2x05.webm')['season'],2)
    def test_upload_retries_are_idempotent(self):
        data=FIXTURE;uid=self.admin('POST','/uploads',json={'filename':'Video.webm','bytes':len(data)}).json()['id']
        cut=len(data)//2
        for _ in range(2):self.assertEqual(self.admin('PUT','/uploads/'+uid+'?offset=0',content=data[:cut]).status_code,200)
        self.assertEqual(self.admin('PUT','/uploads/'+uid+'?offset=0',content=b'x'*cut).status_code,409)
        self.assertEqual(self.admin('PUT','/uploads/'+uid+'?offset='+str(cut),content=data[cut:]).status_code,200)
        ids=[self.admin('POST','/uploads/'+uid+'/finish').json()['id'] for _ in range(3)]
        self.assertEqual(len(set(ids)),1);self.assertEqual(len(self.items()),1)
        self.assertEqual(self.admin('GET','/uploads/'+uid).json()['id'],ids[0])
        self.admin('DELETE','/uploads/'+uid)
        self.assertEqual(len(self.items()),1)
    def test_invalid_uploads_and_private_files(self):
        for name in ['../oops.webm','/secret.mp4','test.svg']:
            self.assertEqual(self.admin('POST','/uploads',json={'filename':name,'bytes':20}).status_code,400)
        uid=self.admin('POST','/uploads',json={'filename':'bad.mp4','bytes':32}).json()['id']
        self.admin('PUT','/uploads/'+uid+'?offset=0',content=b'<script>bad</script>'.ljust(32,b' '))
        self.assertEqual(self.admin('POST','/uploads/'+uid+'/finish').status_code,400)
        self.admin('DELETE','/uploads/'+uid)
        self.assertEqual(len(self.items()),0)
        mid=self.upload();item=self.items()[0]
        self.assertNotIn('filename',item);self.assertNotIn('cover',item)
        self.assertEqual(self.c.get('/apps/mvmplayer/uploads/'+mid+'.webm').status_code,404)
    def test_finish_recovers_renamed_file_after_worker_exit(self):
        uid=self.admin('POST','/uploads',json={'filename':'Recover.webm','bytes':len(FIXTURE)}).json()['id']
        self.admin('PUT','/uploads/'+uid+'?offset=0',content=FIXTURE)
        os.replace(Path(self.mod.UPLOADS)/(uid+'.part'),Path(self.mod.UPLOADS)/(uid+'.webm'))
        r=self.admin('POST','/uploads/'+uid+'/finish');self.assertEqual(r.status_code,200,r.text)
        self.assertEqual(r.json()['id'],uid);self.assertEqual(len(self.items()),1)
    def test_independent_progress_survives_edits_and_metadata(self):
        mid=self.upload()
        for uid,pos in [('a',5),('b',11)]:
            self.pub('PUT','/media/'+mid+'/state',uid,json={'seconds':pos,'duration':16,'speed':1.25,'favorite':True,'played':True})
        before={uid:self.items(uid)[0]['state'] for uid in ('a','b')}
        body={'kind':'episode','title':'Renamed','series':'Changed Series','season':2,'episode':5,'description':'Updated'}
        self.assertEqual(self.admin('PUT','/media/'+mid,json=body).status_code,200)
        self.c.put('/test-only/catalogue')
        candidate=self.admin('POST','/media/'+mid+'/lookup',json={'query':'Example','language':'en'}).json()['results'][0]
        self.assertEqual(self.admin('POST','/media/'+mid+'/lookup/apply',json={'candidate':candidate['id'],'fields':['series','description','cover'],'series_group':True}).status_code,200)
        for uid in ('a','b'):self.assertEqual(self.items(uid)[0]['state'],before[uid])
        self.assertEqual(self.items()[0]['title'],'Renamed')
        self.assertEqual(self.items()[0]['series'],'Example Series')
        self.assertEqual(self.items()[0]['show_id'],123)
    def test_series_lookup_fills_chosen_episodes_and_series_record(self):
        mid=self.upload()
        self.assertEqual(self.admin('PUT','/media/'+mid,json={'kind':'episode','title':'file','series':'My Show','season':1,'episode':3,'description':''}).status_code,200)
        self.c.put('/test-only/catalogue')
        found=self.admin('POST','/series/lookup',json={'query':'Example','language':'en'});self.assertEqual(found.status_code,200,found.text)
        candidate=found.json()['results'][0]
        self.assertEqual(self.admin('POST','/series/remote',json={'candidate':candidate['id']}).status_code,200)
        self.assertEqual(self.admin('POST','/series/apply',json={'name':'My Show','candidate':candidate['id'],'fields':[],'episodes':[],'episode_fields':[]}).status_code,400)
        done=self.admin('POST','/series/apply',json={'name':'My Show','candidate':candidate['id'],'fields':['description','cover'],'episodes':[mid],'episode_fields':['title','description']})
        self.assertEqual(done.status_code,200,done.text);self.assertEqual(done.json()['updated'],1)
        item=self.items()[0];self.assertEqual(item['title'],'Episode 3');self.assertEqual(item['description'],'Story 3');self.assertEqual(item['series'],'My Show');self.assertEqual(item['show_id'],123)
        lib=self.c.get('/pub/mvmplayer/library',headers={'X-Pub-Token':'a'}).json()
        self.assertEqual(lib['series'][0]['name'],'My Show');self.assertTrue(lib['series'][0]['has_cover'])
        self.assertEqual(self.c.get('/pub/mvmplayer/series-cover',params={'name':'My Show'},headers={'X-Pub-Token':'a'}).status_code,200)
        self.assertEqual(self.admin('POST','/series/apply',json={'name':'No Such','candidate':candidate['id'],'fields':['description'],'episodes':[],'episode_fields':[]}).status_code,404)
    def test_known_series_fills_new_episodes_by_itself(self):
        first=self.upload('One.S01E01.webm');second=self.upload('One.S01E02.webm');other=self.upload('Other.S01E01.webm')
        for mid,series,ep in ((first,'My Show',1),(second,'My Show',2),(other,'Other Show',1)):
            self.admin('PUT','/media/'+mid,json={'kind':'episode','title':'file','series':series,'season':1,'episode':ep,'description':''})
        self.c.put('/test-only/catalogue')
        candidate=self.admin('POST','/series/lookup',json={'query':'Example','language':'en'}).json()['results'][0]
        self.admin('POST','/series/apply',json={'name':'My Show','candidate':candidate['id'],'fields':['description'],'episodes':[first],'episode_fields':['title','description']})
        by={i['id']:i for i in self.items()}
        self.assertEqual(by[second]['description'],'')
        self.mod.enrich_known_series()
        by={i['id']:i for i in self.items()}
        self.assertEqual(by[second]['description'],'Story 2');self.assertEqual(by[second]['title'],'Episode 2')
        self.assertEqual(by[other]['description'],'')
    def test_state_validation_and_completion(self):
        mid=self.upload()
        for values in [{'seconds':-1},{'seconds':float('inf')},{'speed':10},{'duration':0}]:
            if values.get('seconds')==float('inf'):continue
            self.assertEqual(self.pub('PUT','/media/'+mid+'/state',json=values).status_code,422)
        self.pub('PUT','/media/'+mid+'/state',json={'seconds':999,'duration':16})
        self.assertEqual(self.items()[0]['state']['seconds'],16)
        self.pub('PUT','/media/'+mid+'/state',json={'completed':True})
        self.assertEqual(self.items()[0]['percent'],100)
        self.pub('PUT','/media/'+mid+'/state',json={'favorite':True})
        self.assertTrue(self.items()[0]['state']['completed'])
        self.assertFalse(self.items('b')[0]['state']['favorite'])
    def test_range_tickets_revocation_and_no_profile_token_in_url(self):
        mid=self.upload();info=self.pub('POST','/media/'+mid+'/ticket').json()
        self.assertNotIn('apphub',info['url']);self.assertEqual(self.c.get('/pub/mvmplayer/stream/'+mid).status_code,401)
        r=self.c.get(info['url'],headers={'Range':'bytes=10-25'});self.assertEqual(r.status_code,206,r.text);self.assertEqual(r.content,FIXTURE[10:26])
        self.assertEqual(self.c.head(info['url']).status_code,200)
        self.assertIn('no-store',r.headers['cache-control'])
        del self.people['a'];self.assertEqual(self.c.get(info['url']).status_code,401)
    def test_subtitles_converted_sanitized_and_deleted(self):
        mid=self.upload();srt='1\n00:00:01,000 --> 00:00:03,000\n<b>Здравей</b> <script>bad</script>\n'
        r=self.admin('POST','/media/'+mid+'/subtitles?language=bg&title=Bulgarian',content=srt.encode('cp1251'));self.assertEqual(r.status_code,200,r.text);sid=r.json()['id']
        r=self.pub('GET','/media/'+mid+'/subtitles/'+sid);self.assertIn('WEBVTT',r.text);self.assertIn('00:00:01.000',r.text);self.assertNotIn('<script>',r.text);self.assertIn('Здравей',r.text)
        self.assertEqual(self.admin('POST','/media/'+mid+'/subtitles',content=b'not timed text').status_code,400)
        self.assertEqual(self.pub('GET','/media/'+mid+'/subtitles/'+sid,'invalid').status_code,401)
        self.assertEqual(self.admin('DELETE','/media/'+mid+'/subtitles/'+sid).status_code,200)
        self.assertEqual(self.pub('GET','/media/'+mid+'/subtitles/'+sid).status_code,404)
    def test_private_collections_and_cascade(self):
        a=self.upload('A.webm');b=self.upload('B.webm')
        pid=self.pub('POST','/collections',json={'title':'Evening','items':[b,a]}).json()['id']
        self.assertEqual(self.pub('GET','/library').json()['collections'][0]['items'],[b,a])
        self.assertEqual(self.pub('GET','/library','b').json()['collections'],[])
        self.assertEqual(self.pub('PUT','/collections/'+pid,'b',json={'title':'Stolen','items':[a]}).status_code,404)
        self.assertEqual(self.pub('DELETE','/collections/'+pid,'b').status_code,404)
        self.admin('DELETE','/media/'+a)
        self.assertEqual(self.pub('GET','/library').json()['collections'][0]['items'],[b])
    def test_delete_removes_file_cover_subtitles_and_everyones_state(self):
        mid=self.upload();self.c.put('/test-only/catalogue')
        candidate=self.admin('POST','/media/'+mid+'/lookup',json={'query':'Series','language':'en'}).json()['results'][0]
        # Inject a trusted source image URL into the cached fixture.
        candidate['cover']='https://static.tvmaze.com/uploads/images/original_untouched/1/1.jpg';self.mod.catalogue.cache('candidate:'+candidate['id'],candidate)
        self.admin('POST','/media/'+mid+'/lookup/apply',json={'candidate':candidate['id'],'fields':['cover']})
        self.admin('POST','/media/'+mid+'/subtitles',content=b'1\n00:00:01,000 --> 00:00:02,000\nHello\n')
        for uid in ('a','b'):self.pub('PUT','/media/'+mid+'/state',uid,json={'seconds':3,'duration':16})
        ticket=self.pub('POST','/media/'+mid+'/ticket').json()['url']
        self.assertEqual(self.pub('GET','/media/'+mid+'/cover').status_code,200)
        self.admin('DELETE','/media/'+mid)
        self.assertEqual(self.items(),[]);self.assertFalse((Path(self.mod.UPLOADS)/(mid+'.webm')).exists())
        with self.mod.db() as c:
            for table in ['state','subtitles','tickets']:self.assertEqual(c.execute('SELECT COUNT(*) FROM '+table).fetchone()[0],0)
        self.assertEqual(self.c.get(ticket).status_code,401)
    def test_series_catalogue_and_optional_movie_suggestions(self):
        mid=self.upload();self.c.put('/test-only/catalogue')
        result=self.admin('POST','/media/'+mid+'/lookup',json={'query':'Example','language':'en'});self.assertEqual(result.status_code,200,result.text)
        candidate=result.json()['results'][0]
        self.admin('POST','/media/'+mid+'/lookup/apply',json={'candidate':candidate['id'],'fields':['series','description']})
        remote=self.pub('GET','/series/'+mid).json();self.assertEqual(len(remote['seasons']),5);self.assertEqual(len(remote['episodes']),50)
        movie=self.upload('Example.Movie.2024.webm')
        result=self.admin('POST','/media/'+movie+'/lookup',json={'query':'Example Movie','language':'bg'}).json()['results'][0]
        self.assertEqual(result['source'],'Wikipedia')
        self.assertEqual(self.admin('POST','/media/'+movie+'/lookup/apply',json={'candidate':result['id'],'fields':['filename']}).status_code,400)
        self.assertEqual(self.admin('POST','/media/'+movie+'/lookup',json={'query':'Example','language':'xx'}).status_code,400)
    def test_catalogue_fixed_hosts(self):
        allowed=self.mod.catalogue.allowed
        for url in ['http://api.tvmaze.com/','https://127.0.0.1/','https://api.tvmaze.com.evil.org/','https://api.tvmaze.com:8443/','https://user:pass@api.tvmaze.com/']:
            self.assertFalse(allowed(url))
        self.assertTrue(allowed('https://api.tvmaze.com/shows/1'))
        self.assertFalse(allowed('https://en.wikipedia.org/',image=True))
        self.assertTrue(allowed('https://upload.wikimedia.org/test.jpg',image=True))

    def test_optional_cover_failure_keeps_text_and_manual_cover(self):
        mid=self.upload('Example.Movie.2024.webm')
        import base64
        png=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==')
        self.assertEqual(self.admin('PUT','/media/'+mid+'/cover',content=png).status_code,200)
        self.assertEqual(self.admin('PUT','/media/'+mid+'/cover',content=b'<svg>unsafe</svg>').status_code,400)
        self.c.put('/test-only/catalogue')
        candidate=self.admin('POST','/media/'+mid+'/lookup',json={'query':'Example','language':'en'}).json()['results'][0]
        candidate['cover']='https://upload.wikimedia.org/missing.jpg';self.mod.catalogue.cache('candidate:'+candidate['id'],candidate)
        self.mod.catalogue.fetch=AsyncMock(side_effect=HTTPException(502,'catalogueUnavailable'))
        r=self.admin('POST','/media/'+mid+'/lookup/apply',json={'candidate':candidate['id'],'fields':['description','cover']})
        self.assertEqual(r.status_code,200,r.text);self.assertTrue(r.json()['cover_missing'])
        self.assertEqual(self.items()[0]['description'],'A movie description.')
        self.assertEqual(self.pub('GET','/media/'+mid+'/cover').content,png)

    def test_lookup_checks_exact_episode_ranks_matches_and_separates_cache(self):
        mid=self.upload();calls=[]
        async def fetch(url,params=None,image=False):
            calls.append((url,dict(params or {})))
            if url.endswith('/search/shows'):
                return [dict(show=dict(id=n,name='Same Title',url=f'https://www.tvmaze.com/shows/{n}/same',premiered=f'{year}-01-01',image=None,genres=[],summary='',network={'name':network,'country':{'name':'Country'}})) for n,year,network in [(1,1990,'Old Network'),(2,2020,'New Network')]]
            if '/shows/1/episodebynumber' in url:return None
            return dict(season=params['season'],number=params['number'],name=f"Matching episode {params['number']}",summary='Exact story',airdate='2021-04-05')
        self.mod.catalogue.fetch=fetch
        results=self.admin('POST','/media/'+mid+'/lookup',json={'query':'Same Title','language':'en'}).json()['results']
        self.assertEqual([r['show_id'] for r in results],[2,1])
        self.assertEqual(results[0]['episode']['title'],'Matching episode 5')
        self.assertEqual(results[0]['episode']['airdate'],'2021-04-05')
        self.assertEqual(results[0]['network'],'New Network')
        self.assertEqual(results[1]['episode']['status'],'missing')
        count=len(calls)
        self.admin('POST','/media/'+mid+'/lookup',json={'query':'Same Title','language':'en'})
        self.assertEqual(len(calls),count)
        other=self.upload('Example.Series.S02E06.webm')
        results=self.admin('POST','/media/'+other+'/lookup',json={'query':'Same Title','language':'en'}).json()['results']
        self.assertEqual(results[0]['episode']['number'],6)
        self.assertGreater(len(calls),count)

    def test_episode_fields_apply_per_episode_and_preserve_progress(self):
        a=self.upload();b=self.upload('Example.Series.S02E06.webm');missing=self.upload('Example.Series.S02E99.webm')
        self.c.put('/test-only/catalogue')
        for uid in ('a','b'):self.pub('PUT','/media/'+a+'/state',uid,json={'seconds':7,'duration':16,'played':True})
        before={uid:self.items(uid)[-1]['state'] for uid in ('a','b')}
        candidate=self.admin('POST','/media/'+a+'/lookup',json={'query':'Example','language':'en'}).json()['results'][0]
        r=self.admin('POST','/media/'+a+'/lookup/apply',json={'candidate':candidate['id'],'fields':['series','episode_title','episode_description'],'series_group':True})
        self.assertEqual(r.status_code,200,r.text)
        items={i['id']:i for i in self.items()}
        self.assertEqual((items[a]['title'],items[a]['description']),('Episode 5','Story 5'))
        self.assertEqual((items[b]['title'],items[b]['description']),('Episode 6','Story 6'))
        self.assertNotEqual(items[missing]['title'],'Episode 5')
        for uid in ('a','b'):
            state=next(i['state'] for i in self.items(uid) if i['id']==a)
            self.assertEqual(state,before[uid])
        # A candidate verified for E05 must never rename E06 using E05 data.
        self.assertEqual(self.admin('POST','/media/'+b+'/lookup/apply',json={'candidate':candidate['id'],'fields':['episode_title']}).status_code,400)


if __name__=='__main__':
    if '--serve' in sys.argv:
        import uvicorn
        app,mod,people,temp=build()
        try:uvicorn.run(app,host='127.0.0.1',port=2088,log_level='warning')
        finally:temp.cleanup()
    else:unittest.main()
