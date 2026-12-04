async function avatarFrom(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 12 * 1024 * 1024) {
    throw new Error('Use uma foto JPEG, PNG ou WebP de até 12 MB.');
  }
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 192;
    const side = Math.min(bitmap.width, bitmap.height);
    canvas.getContext('2d').drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 192, 192);
    return canvas.toDataURL('image/jpeg', .8);
  } finally { bitmap.close(); }
}

export function mountStudentProfile({ root, client, auth, onName }) {
  if (!root) return;
  const dialog = root.querySelector('dialog');
  const form = dialog.querySelector('form');
  const name = form.querySelector('input[type=text]');
  const photo = form.querySelector('input[type=file]');
  const submit = form.querySelector('[type=submit]');
  const status = dialog.querySelector('[role=status]');
  const avatar = root.querySelector('img');
  const opener = root.querySelector('[data-open-profile]');
  let current;
  let revision = 0;
  let clearPhoto = false;
  const table = () => client.from('perfis_alunos');
  const display = profile => {
    name.value = profile?.nome_exibicao || current.name;
    onName(name.value);
    const image = profile?.foto;
    avatar.hidden = !image;
    if (image) avatar.src = image;
    else avatar.removeAttribute('src');
  };
  opener.addEventListener('click', () => {
    if (!current) return;
    photo.value = '';
    clearPhoto = false;
    name.value = current.profile?.nome_exibicao || current.name;
    status.textContent = '';
    dialog.showModal();
  });
  dialog.querySelector('[data-close-profile]').addEventListener('click', () => dialog.close());
  dialog.querySelector('[data-clear-photo]').addEventListener('click', () => {
    photo.value = '';
    clearPhoto = true;
    status.textContent = 'A foto será removida ao salvar.';
  });
  const password = dialog.querySelector('[data-profile-password]');
  password.addEventListener('click', async () => {
    const turn = revision;
    password.disabled = true;
    try {
      const { data } = await client.auth.getUser();
      if (turn !== revision) return;
      const result = data?.user?.email && await auth.recover(data.user.email);
      if (turn === revision) status.textContent = result?.status === 'sent'
        ? 'Enviamos um link para trocar a senha ao e-mail da sua conta.'
        : 'Não foi possível enviar o link. Tente novamente.';
    } catch {
      if (turn === revision) status.textContent = 'Não foi possível enviar o link. Tente novamente.';
    } finally { password.disabled = false; }
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const value = name.value.trim();
    if (!current || submit.disabled || !value) return;
    const turn = revision;
    submit.disabled = true;
    try {
      const file = photo.files[0];
      const image = file ? await avatarFrom(file) : clearPhoto ? null : current.profile?.foto || null;
      if (turn !== revision) return;
      const fields = { nome_exibicao: value, foto: image };
      const write = current.profile ? table().update(fields).not('aluno_id', 'is', null) : table().insert(fields);
      const result = await write.select('nome_exibicao').single();
      if (result.error) throw new Error('Não foi possível salvar o perfil. Tente novamente.');
      if (turn !== revision) return;
      current.profile = fields;
      display(fields);
      photo.value = '';
      clearPhoto = false;
      status.textContent = 'Perfil atualizado.';
    } catch (error) {
      if (turn === revision) status.textContent = error.message || 'Não foi possível salvar o perfil.';
    } finally { submit.disabled = false; }
  });
  return {
    async open(fallback) {
      const turn = ++revision;
      current = { name: fallback };
      opener.disabled = true;
      display(null);
      try {
        const { data, error } = await table().select('nome_exibicao,foto').maybeSingle();
        if (turn !== revision || error) return;
        current.profile = data;
        display(data);
        opener.disabled = false;
      } catch { /* The library remains usable if the profile is unavailable. */ }
    },
    clear() {
      revision++;
      current = null;
      opener.disabled = true;
      if (dialog.open) dialog.close();
      form.reset();
      avatar.hidden = true;
      avatar.removeAttribute('src');
      status.textContent = '';
    },
  };
}
