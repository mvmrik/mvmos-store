(() => {
  const shell = globalThis.mvmExt;
  const translations = {
    en: ["Approve", "Decline", "Open tab", "Click", "Fill"],
    bg: ["Потвърди", "Откажи", "Отвори таб", "Натисни", "Попълни"],
    de: ["Bestätigen", "Ablehnen", "Tab öffnen", "Klicken", "Ausfüllen"],
    es: ["Aprobar", "Rechazar", "Abrir pestaña", "Hacer clic", "Rellenar"],
    fr: ["Approuver", "Refuser", "Ouvrir un onglet", "Cliquer", "Remplir"],
    ja: ["承認", "拒否", "タブを開く", "クリック", "入力"],
    pt: ["Aprovar", "Recusar", "Abrir guia", "Clicar", "Preencher"],
    ru: ["Подтвердить", "Отклонить", "Открыть вкладку", "Нажать", "Заполнить"],
    zh: ["批准", "拒绝", "打开标签页", "点击", "填写"]
  };

  const [approve, decline, open, click, fill] = translations[shell.lang.split('-')[0]] || translations.en;

  const review = document.createElement('dialog');
  review.style.cssText = 'max-width:90%;max-height:85%;overflow:auto;overflow-wrap:anywhere;' +
    'color:#cdd6f4;background:#1e1e2e;border:1px solid #636780;border-radius:8px;padding:16px';
  review.addEventListener('cancel', event => event.preventDefault());
  document.body.append(review);

  let frameReady = false;
  let attempt;
  let offeredProof = '';
  let confirmedProof = '';
  let mismatchedProof = '';
  let retryAfter = 0;
  let displayedJob;
  let currentTab = '';

  function paragraph(text) {
    const p = document.createElement('p');
    p.style.whiteSpace = 'pre-wrap';
    p.textContent = text;
    review.append(p);
  }

  function showJob(job) {
    if (displayedJob === job?.id) return;
    displayedJob = job?.id;
    review.replaceChildren();
    if (!job) {
      review.close();
      return;
    }
    paragraph({open_tab: open, click, fill}[job.action]);
    for (const value of [job.title, job.origin, job.label, job.url, job.action === 'fill' && job.text]) {
      if (value) paragraph(value);
    }
    for (const [label, approved] of [[approve, true], [decline, false]]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.style.marginInlineEnd = '8px';
      button.onclick = () => {
        for (const control of review.querySelectorAll('button')) control.disabled = true;
        request({type: 'review', job: job.id, approved, proof: confirmedProof}).finally(() => {
          for (const control of review.querySelectorAll('button')) control.disabled = false;
        });
      };
      review.append(button);
    }
    if (!review.open) review.showModal();
  }

  let running = Promise.resolve();
  let pending = 0;
  function request(message) {
    if (pending && message.type === 'status') return;
    pending++;
    running = running.then(async () => {
      const state = await shell.sendToBackground(message);
      if (!state || state.error) {
        shell.postToFrame({type: 'mvmai-browser-error'});
        return;
      }
      const proof = state.proof === mismatchedProof ? '' : state.proof;
      if (proof !== offeredProof) {
        confirmedProof = '';
        currentTab = '';
        offeredProof = proof;
        shell.postToFrame({type: 'mvmai-browser-proof', proof});
      }
      if (confirmedProof) {
        const current = JSON.stringify(state.current);
        if (current !== currentTab || message.type === 'link') {
          currentTab = current;
          shell.postToFrame({type: 'mvmai-browser-current', proof: confirmedProof, tab: state.current});
        }
      }

      showJob(confirmedProof ? state.jobs[0] : null);
      if (!proof && Date.now() >= retryAfter && (!state.paired || mismatchedProof)) {
        const challenge = await shell.sendToBackground({type: 'begin-login'});
        if (challenge?.state && challenge.challenge) {
          attempt = challenge.state;
          shell.postToFrame({type: 'mvmai-browser-challenge', ...challenge});
        }
        retryAfter = Date.now() + 5000;
      }
    }).catch(() => shell.postToFrame({type: 'mvmai-browser-error'})).finally(() => pending--);
    return running;
  }

  shell.onFrameReady(() => {
    frameReady = true;
    offeredProof = confirmedProof = mismatchedProof = '';
    currentTab = '';
    retryAfter = 0;
    request({type: 'status'});
  });
  shell.onFrameMessage('mvmai-login-grant', message => {
    if (!attempt || message.state !== attempt || typeof message.grant !== 'string') return;
    attempt = null;
    request({type: 'finish-login', state: message.state, grant: message.grant});
  });
  shell.onFrameMessage('mvmai-session-ready', message => {
    if (message.proof === offeredProof) confirmedProof = offeredProof;
  });
  shell.onFrameMessage('mvmai-session-mismatch', message => {
    if (!offeredProof || message.proof !== offeredProof) return;
    mismatchedProof = offeredProof;
    confirmedProof = '';

    showJob(null);
    request({type: 'status'});
  });
  shell.onFrameMessage('mvmai-retry-proof', message => {
    if (message.proof === offeredProof) offeredProof = confirmedProof = '';
  });
  shell.onFrameMessage('mvmai-link-tab', message => {
    if (confirmedProof && message.proof === confirmedProof) request({type: 'link', proof: confirmedProof});
  });
  setInterval(() => { if (frameReady) request({type: 'status'}); }, 1000);
})();
