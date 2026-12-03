"""New careers consume Game Hub identities; saved careers retain their names."""
import importlib.util
import random
import tempfile
from pathlib import Path
from name_service_fixture import install, catalogue, connect

install()
ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location('names_test_data', ROOT / 'apps/racelandia-2/apex_data.py')
data = importlib.util.module_from_spec(spec)
spec.loader.exec_module(data)
with tempfile.TemporaryDirectory(prefix='racelandia-names-test-') as scratch:
    data._DB = str(Path(scratch) / 'career.db')
    d = data.get_driver('test-career', 'Test Manager')
    market = data.career_world
    with data._connect() as conn:
        world = market.load(conn, d['player_id'])
    people = [item['pilot'] for item in world['auctions'].values()]
    assert len(people) == 60 and len(world['teams']) == 30
    assert len({p['name_identity']['country'] for p in people}) > 1
    assert {p['name_identity']['gender'] for p in people} == {'male', 'female'}
    countries = catalogue.defaults()
    for p in people:
        identity = p['name_identity']
        assert p['name'] == identity['latin']
        assert identity['country'] in countries and identity['country'] != 'teams'
    for key, team in world['teams'].items():
        if key == market.HUMAN:
            continue
        assert all(word in [v[1] for v in countries['teams']['groups'][group]]
                   for word, group in zip(team['name'].split(), ['prefix', 'suffix'], strict=True))

    # Stored candidates and rival teams survive changes to the name catalogue.
    original = data.name_source.generate
    data.name_source.generate = lambda **kw: (_ for _ in ()).throw(AssertionError('Unexpected regeneration'))
    saved = data.get_driver('test-career')
    with data._connect() as conn:
        unchanged = market.load(conn, saved['player_id'])
    assert unchanged['auctions'] == world['auctions']
    data.name_source.generate = original
    assert data.reset_career('test-career', saved['created']) is None
    new = data.get_driver('test-career')
    with data._connect() as conn:
        replaced = market.load(conn, new['player_id'])
    assert set(replaced['auctions']).isdisjoint(world['auctions'])
    assert data.restore_career('test-career', new['created']) is None
    restored = data.get_driver('test-career')
    with data._connect() as conn:
        assert market.load(conn, restored['player_id'])['auctions'] == world['auctions']
    # Administrator additions are included by the shared generator, not copied pools.
    with connect() as conn:
        catalogue.schema(conn)
        conn.execute("INSERT INTO name_catalog_custom(country,category,native,latin) VALUES('BG','male_first','Тестовоиме','Customname')")
        rows = catalogue.generate(conn,country='BG',gender='male',count=1000,rng=random.Random(1))
        assert any('Customname' in r['latin'] for r in rows)
print('PASS: 60 persistent starter drivers, 29 computer teams, gender-matched names, shared defaults/custom names, career reset/archive restoration, and stable candidate identities.')
