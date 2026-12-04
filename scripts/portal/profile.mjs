async function avatarBitmap(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 12 * 1024 * 1024) {
    throw new Error('Use uma foto JPEG, PNG ou WebP de até 12 MB.');
  }
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { throw new Error('Não foi possível abrir esta foto. Tente salvar uma cópia em JPEG.'); }
}

export function avatarCrop(width, height, zoom, horizontal, vertical) {
  const side = Math.min(width, height) / zoom;
  return { side, x: (width - side) * (horizontal + 100) / 200,
    y: (height - side) * (vertical + 100) / 200 };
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
  const fallback = root.querySelector('[data-account-fallback]');
  const opener = root.querySelector('[data-open-profile]');
  const canvas = dialog.querySelector('[data-avatar-crop]');
  const previousPhoto = dialog.querySelector('[data-avatar-current]');
  const noPhoto = dialog.querySelector('[data-avatar-empty]');
  const adjust = dialog.querySelector('[data-avatar-adjust]');
  const ranges = [...adjust.querySelectorAll('input[type=range]')];
  let bitmap;
  let photoRevision = 0;
  let loadingPhoto = false;
  let current;
  let revision = 0;
  let clearPhoto = false;
  const table = () => client.from('perfis_alunos');
  const resetCrop = () => {
    photoRevision++;
    bitmap?.close();
    bitmap = null;
    loadingPhoto = false;
    photo.value = '';
    ranges.forEach(range => { range.value = range.defaultValue; });
  };
  const preview = () => {
    const saved = !clearPhoto && current?.profile?.foto;
    canvas.hidden = adjust.hidden = !bitmap;
    previousPhoto.hidden = Boolean(bitmap || !saved);
    noPhoto.hidden = Boolean(bitmap || saved);
    if (saved) previousPhoto.src = saved;
    else previousPhoto.removeAttribute('src');
    if (!bitmap) return;
    const crop = avatarCrop(bitmap.width, bitmap.height, ...ranges.map(range => Number(range.value)));
    canvas.getContext('2d').drawImage(bitmap, crop.x, crop.y, crop.side, crop.side, 0, 0, canvas.width, canvas.height);
  };
  for (const range of ranges) range.addEventListener('input', preview);
  photo.addEventListener('change', async () => {
    const file = photo.files[0];
    if (!file) return;
    const turn = ++photoRevision;
    loadingPhoto = true;
    submit.disabled = true;
    status.textContent = 'Preparando prévia…';
    try {
      const decoded = await avatarBitmap(file);
      if (turn !== photoRevision) { decoded.close(); return; }
      bitmap?.close();
      bitmap = decoded;
      clearPhoto = false;
      ranges.forEach(range => { range.value = range.defaultValue; });
      preview();
      status.textContent = 'Ajuste o zoom e a posição antes de salvar.';
    } catch (error) {
      if (turn === photoRevision) status.textContent = error.message;
    } finally {
      if (turn === photoRevision) { loadingPhoto = false; submit.disabled = false; }
    }
  });
  const display = profile => {
    name.value = profile?.nome_exibicao || current.name;
    onName(name.value);
    const image = profile?.foto;
    avatar.hidden = !image;
    fallback.hidden = Boolean(image);
    if (image) avatar.src = image;
    else avatar.removeAttribute('src');
  };
  opener.addEventListener('click', () => {
    if (!current || photo.disabled) return;
    resetCrop();
    submit.disabled = false;
    clearPhoto = false;
    name.value = current.profile?.nome_exibicao || current.name;
    status.textContent = '';
    preview();
    dialog.showModal();
  });
  dialog.querySelector('[data-close-profile]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', resetCrop);
  dialog.querySelector('[data-clear-photo]').addEventListener('click', () => {
    if (photo.disabled) return;
    resetCrop();
    submit.disabled = false;
    clearPhoto = true;
    preview();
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
    if (!current || submit.disabled || loadingPhoto || !value) return;
    const turn = revision;
    submit.disabled = true;
    photo.disabled = true;
    try {
      const image = bitmap ? canvas.toDataURL('image/jpeg', .8) : clearPhoto ? null : current.profile?.foto || null;
      if (turn !== revision) return;
      const fields = { nome_exibicao: value, foto: image };
      const write = current.profile ? table().update(fields).not('aluno_id', 'is', null) : table().insert(fields);
      const result = await write.select('nome_exibicao').single();
      if (result.error) throw new Error('Não foi possível salvar o perfil. Tente novamente.');
      if (turn !== revision) return;
      current.profile = fields;
      display(fields);
      resetCrop();
      clearPhoto = false;
      preview();
      status.textContent = 'Perfil atualizado.';
    } catch (error) {
      if (turn === revision) status.textContent = error.message || 'Não foi possível salvar o perfil.';
    } finally { submit.disabled = false; photo.disabled = false; }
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
      resetCrop();
      opener.disabled = true;
      if (dialog.open) dialog.close();
      form.reset();
      avatar.hidden = true;
      fallback.hidden = false;
      avatar.removeAttribute('src');
      status.textContent = '';
    },
  };
}
