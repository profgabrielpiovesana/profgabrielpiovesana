(() => {
  const key = 'site-tema';
  let saved;
  try { saved = localStorage.getItem(key); } catch { /* preference is optional */ }
  const system = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
  let preference = ['dark', 'light'].includes(saved) ? saved : 'auto';
  const root = document.documentElement;
  const apply = () => {
    root.dataset.theme = preference === 'auto' ? (system?.matches ? 'dark' : 'light') : preference;
  };
  apply();
  document.addEventListener('DOMContentLoaded', () => {
    const button = document.querySelector('#theme-toggle');
    const syncEmbed = () => {
      const embed = document.querySelector('.testimonial-to-embed');
      if (!embed || typeof embed.getAttribute !== 'function') return;
      const isDark = document.documentElement.dataset.theme === 'dark';
      const url = embed.getAttribute(isDark ? 'data-url-dark' : 'data-url-light');
      if (!url) return;
      embed.setAttribute('data-url', url);
      const iframe = typeof embed.querySelector === 'function' ? embed.querySelector('iframe') : null;
      if (iframe && iframe.src !== url) iframe.src = url;
    };
    const update = () => {
      if (button) {
        const dark = document.documentElement.dataset.theme === 'dark';
        const action = button.querySelector?.('[data-theme-action]');
        if (action) {
          button.removeAttribute('aria-pressed');
          action.textContent = dark ? 'Modo claro' : 'Modo escuro';
        } else button.setAttribute('aria-pressed', String(dark));
      }
      syncEmbed();
    };
    const select = document.querySelector('select#theme-preference');
    const choose = value => {
      preference = value;
      try { localStorage.setItem(key, value); } catch { /* session only */ }
      apply();
      update();
    };
    if (select?.tagName === 'SELECT') {
      select.value = preference;
      select.addEventListener('change', () => choose(select.value));
    }
    system?.addEventListener?.('change', () => {
      if (preference === 'auto') { apply(); update(); }
    });
    apply();
    update();
    if (!button) return;
    button.addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      choose(next);
    });
  });
})();
