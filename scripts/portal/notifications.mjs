export function mountNotifications({ root, client, openTarget }) {
  if (!root) return;
  const list = root.querySelector('ul');
  const badge = root.querySelector('[data-unread]');
  const markAll = root.querySelector('button');
  const status = root.querySelector('[role=status]');
  let revision = 0;
  let busy = false;
  const table = () => client.from('notificacoes_portal');
  const refresh = async () => {
    if (root.hidden) return;
    const turn = ++revision;
    try {
      const [recent, unread] = await Promise.all([
        table().select('id,titulo,lida,aula_id,comentario_id,material_id').order('id', { ascending: false }).limit(30),
        table().select('id', { count: 'exact', head: true }).eq('lida', false),
      ]);
      if (turn !== revision) return;
      if (recent.error || unread.error) throw new Error('Falha ao carregar notificações');
      badge.textContent = unread.count ? String(unread.count) : '';
      markAll.disabled = !unread.count;
      list.replaceChildren();
      status.textContent = recent.data.length ? '' : 'Nenhuma notificação.';
      for (const item of recent.data) {
        const row = document.createElement('li');
        const target = document.createElement('button');
        target.type = 'button';
        target.textContent = item.titulo;
        target.addEventListener('click', async () => {
          root.open = false;
          try {
            await openTarget(item);
            if (!item.lida) await mark(item.id);
          } catch {
            root.open = true;
            status.textContent = 'Não foi possível abrir esta notificação.';
          }
        });
        row.append(target);
        if (!item.lida) {
          const read = document.createElement('button');
          read.type = 'button';
          read.textContent = 'Marcar como lida';
          read.setAttribute('aria-label', `Marcar como lida: ${item.titulo}`);
          read.addEventListener('click', () => void mark(item.id));
          row.append(read);
        }
        list.append(row);
      }
    } catch {
      if (turn === revision) status.textContent = 'Não foi possível carregar as notificações.';
    }
  };
  const mark = async id => {
    if (busy || root.hidden) return;
    busy = true;
    try {
      const update = table().update({ lida: true }).eq('lida', false);
      const { error } = await (id == null ? update : update.eq('id', id));
      if (error) throw error;
      await refresh();
    } catch {
      root.open = true;
      status.textContent = 'Não foi possível marcar como lida.';
    } finally {
      busy = false;
    }
  };
  markAll.addEventListener('click', () => void mark());
  root.addEventListener('toggle', () => { if (root.open) void refresh(); });
  window.addEventListener('focus', refresh);
  window.setInterval(refresh, 30000);
  return {
    show(active) {
      revision++;
      root.hidden = !active;
      root.open = false;
      list.replaceChildren();
      markAll.disabled = true;
      badge.textContent = '';
      status.textContent = '';
      if (active) void refresh();
    },
  };
}
