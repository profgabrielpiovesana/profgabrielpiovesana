(() => {
  const menus = [...document.querySelectorAll('.portal-header-actions > details')];
  const button = document.querySelector('#home-menu');
  const sections = button?.parentElement;
  const expanded = () => button?.getAttribute('aria-expanded') === 'true';
  const collapse = () => button?.setAttribute('aria-expanded', 'false');

  function closeOutside(event) {
    for (const menu of menus) {
      if (menu.open && !menu.contains(event.target) && !menu.querySelector('dialog[open]')) {
        menu.open = false;
      }
    }
    if (!sections?.contains(event.target)) collapse();
  }
  document.addEventListener('click', closeOutside, true);
  document.addEventListener('focusin', closeOutside);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    if (expanded()) {
      collapse();
      button.focus();
    }
    for (const menu of menus) {
      if (!menu.open) continue;
      menu.open = false;
      menu.querySelector('summary').focus();
    }
  });
  if (button) {
    button.onclick = () => button.setAttribute('aria-expanded', String(!expanded()));
    sections.querySelector('#home-links').addEventListener('click', collapse);
    matchMedia('(max-width: 1000px)').addEventListener('change', collapse);
  }
})();
