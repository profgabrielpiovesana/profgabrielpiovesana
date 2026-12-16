export function mountStudentTour({ root, document, navigate, restore, getTopics }) {
  const $ = selector => document.querySelector(selector);
  const panel = $('#student-tour');
  const spotlight = $('#student-tour-spotlight');
  const compact = globalThis.matchMedia('(max-width: 800px)');
  const invite = $('#student-tour-invite');
  const title = $('#student-tour-title');
  const previous = panel.querySelector('[data-tour-back]');
  const next = panel.querySelector('[data-tour-next]');
  const account = $('#student-profile');
  const accountMenu = account.querySelector('summary');
  const profile = account.querySelector('dialog');
  const shortcutsToggle = $('#shortcut-toggle');
  const profileButton = account.querySelector('[data-open-profile]');
  const replay = $('#student-tour-replay');
  const seen = new Set();
  let student;
  let target;
  let openedAccount = false;
  let openedProfile = false;
  let step = -1;
  let animation;
  let returnFocus;

  const storageKey = () => `portal-prof-gabriel:tour-v1:${student}`;
  const markSeen = () => {
    invite.hidden = true;
    if (!student) return;
    seen.add(student);
    try { localStorage.setItem(storageKey(), '1'); } catch { /* Storage is optional. */ }
  };
  const offer = id => {
    student = id;
    let saved = false;
    try { saved = localStorage.getItem(storageKey()) === '1'; } catch { /* Storage is optional. */ }
    invite.hidden = saved || seen.has(id);
  };
  const profileClosed = () => {
    if (openedProfile && !profile.open) finish();
  };
  const clearHighlight = () => {
    target?.classList.remove('student-tour-highlight');
    target = null;
    if (openedProfile) {
      openedProfile = false;
      root.append(spotlight, panel);
      if (profile.open) profile.close();
    }
    if (openedAccount) {
      openedAccount = false;
      account.open = false;
    }
  };
  const stop = () => {
    if (step < 0) return;
    step = -1;
    cancelAnimationFrame(animation);
    panel.hidden = spotlight.hidden = true;
    clearHighlight();
  };
  const finish = () => {
    stop();
    restore();
    if (returnFocus === replay) accountMenu.focus();
    else $('#student-title').focus();
  };
  const example = () => {
    const topics = getTopics().filter(topic => ['fisica', 'matematica'].includes(topic.disciplina));
    return topics.find(topic => topic.aulas_portal.length) || topics[0];
  };
  const openTopic = () => {
    const topic = example();
    navigate(topic?.disciplina || 'fisica');
    const row = Array.from(root.querySelectorAll('.topic-row')).find(row => row.getAttribute('data-topic') === topic?.nome);
    if (!row) return $('#library-title');
    row.closest('.topic-unit').open = true;
    row.open = true;
    return row.querySelector('.topic-actions');
  };
  const shortcutsMenuStep = ['Abra os atalhos', 'Na página da disciplina, toque no botão ☰ para ver os atalhos.', () => {
    navigate(example()?.disciplina || 'fisica');
    return shortcutsToggle;
  }];
  const paymentsButton = $('#student-payments-open');
  const paymentsStep = ['Pagamentos', 'No menu da conta, abra Pagamentos para consultar vencimentos, conferir o que já foi pago e pagar cobranças em aberto com Pix.', () => {
    openedAccount = account.open = true;
    return paymentsButton;
  }];
  const steps = [
    ['Sua biblioteca', 'Abra Matemática ou Física para encontrar os temas da disciplina.', () => {
      navigate('');
      return $('#subject-' + (example()?.disciplina || 'fisica'));
    }],
    ['Materiais do tema', 'Dentro do tema, veja as videoaulas, os PDFs em Materiais de aula e as Listas disponíveis.', openTopic],
    ['Comentários da aula', 'Nas videoaulas, use Comentários para enviar uma dúvida ou Responder para continuar uma conversa.', () => {
      const topic = example();
      const lesson = topic?.aulas_portal[0];
      if (!lesson) return openTopic();
      navigate(topic.disciplina, topic.nome, 'videos', lesson.id);
      return root.querySelector('[data-comment-title]');
    }],
    shortcutsMenuStep,
    ['Atalhos da biblioteca', 'Use os atalhos para voltar ao início, buscar aulas ou materiais e abrir a lista de aulas da disciplina.', () => {
      navigate(example()?.disciplina || 'fisica');
      if (compact.matches) shortcutsToggle.click();
      return $('#library-shortcut-card');
    }],
    ['Enviados para mim', 'Aqui ficam os materiais que o professor enviou diretamente para você.', () => {
      navigate('');
      return $('#subject-individual');
    }],
    ['Notificações', 'Abra o sininho para ver novidades e ir direto ao material ou comentário.', () => {
      navigate('');
      return $('#portal-notifications summary');
    }],
    ['Abra o menu da conta', 'Clique ou toque na sua foto ou no botão Conta, no topo da página.', () => {
      account.open = false;
      return accountMenu;
    }],
    paymentsStep,
    ['Onde fica Meu perfil', 'No menu da conta, selecione Meu perfil.', () => {
      openedAccount = account.open = true;
      return profileButton;
    }],
    ['Meu perfil', 'Use Foto do perfil para trocar sua foto. Aqui também dá para editar seu nome de exibição e pedir um link para trocar a senha.', () => {
      openedAccount = account.open = true;
      profileButton.click();
      if (!profile.open) {
        account.open = false;
        return accountMenu;
      }
      openedProfile = true;
      profile.append(spotlight, panel);
      return $('#profile-photo');
    }],
  ];
  const availableSteps = () => steps.filter(item =>
    (item !== shortcutsMenuStep || compact.matches) &&
    (item !== paymentsStep || !paymentsButton.hidden));
  let visibleSteps = availableSteps();
  const place = () => {
    if (step < 0) return;
    const rect = target.getBoundingClientRect();
    const padding = 5;
    Object.assign(spotlight.style, {
      left: `${rect.left - padding}px`,
      top: `${rect.top - padding}px`,
      width: `${rect.width + 2 * padding}px`,
      height: `${rect.height + 2 * padding}px`,
    });
    const bounds = panel.getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    const height = document.documentElement.clientHeight;
    const gap = 12;
    const center = rect.left + rect.width / 2;
    const left = Math.max(gap, Math.min(center - bounds.width / 2, width - bounds.width - gap));
    const below = rect.bottom + gap;
    const above = rect.top - bounds.height - gap;
    const fitsBelow = below + bounds.height <= height - gap;
    panel.dataset.placement = fitsBelow ? 'below' : above >= gap ? 'above' : 'dock';
    panel.style.setProperty('--tour-left', `${left}px`);
    panel.style.setProperty('--tour-top', `${fitsBelow ? below : above}px`);
    panel.style.setProperty('--tour-arrow', `${Math.max(16, Math.min(center - left, bounds.width - 16))}px`);
  };
  const queuePlacement = () => {
    if (step < 0) return;
    cancelAnimationFrame(animation);
    animation = requestAnimationFrame(place);
  };
  const show = index => {
    clearHighlight();
    step = index;
    const [heading, description, locate] = visibleSteps[step];
    target = locate();
    target.classList.add('student-tour-highlight');
    panel.querySelector('[data-tour-step]').textContent = `${step + 1} de ${visibleSteps.length}`;
    title.textContent = heading;
    panel.querySelector('[data-tour-description]').textContent = description;
    previous.disabled = step === 0;
    next.textContent = step === visibleSteps.length - 1 ? 'Concluir' : 'Avançar';
    panel.hidden = spotlight.hidden = false;
    const rect = target.getBoundingClientRect();
    const viewportHeight = document.documentElement.clientHeight;
    if (rect.top < 0 || rect.bottom > viewportHeight * .75) {
      target.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
    place();
    title.focus({ preventScroll: true });
  };
  const start = event => {
    visibleSteps = availableSteps();
    returnFocus = event.currentTarget;
    markSeen();
    account.open = false;
    show(0);
  };
  invite.querySelector('[data-tour-start]').addEventListener('click', start);
  invite.querySelector('[data-tour-dismiss]').addEventListener('click', () => {
    markSeen();
    $('#student-title').focus();
  });
  replay.addEventListener('click', start);
  previous.addEventListener('click', () => show(step - 1));
  next.addEventListener('click', () => step === visibleSteps.length - 1 ? finish() : show(step + 1));
  document.addEventListener('click', event => {
    if (!target?.contains(event.target) ||
        ![shortcutsToggle, accountMenu, paymentsButton, profileButton].includes(target)) return;
    event.preventDefault();
    event.stopPropagation();
    show(step + 1);
  }, true);
  compact.addEventListener('change', () => {
    const current = visibleSteps[step];
    visibleSteps = availableSteps();
    if (current) show(visibleSteps.indexOf(current === shortcutsMenuStep ? steps[steps.indexOf(shortcutsMenuStep) + 1] : current));
  });
  panel.querySelector('[data-tour-skip]').addEventListener('click', finish);
  profile.addEventListener('close', profileClosed);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || step < 0) return;
    event.preventDefault();
    finish();
  });
  globalThis.addEventListener('resize', queuePlacement);
  document.addEventListener('scroll', queuePlacement, true);

  return {
    offer,
    stop,
    clear() {
      stop();
      invite.hidden = true;
      student = undefined;
      returnFocus = undefined;
    },
  };
}
