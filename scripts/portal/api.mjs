import { getClient } from './client.mjs';
import { validateStudent, validateMaterial, validatePdf } from './rules.mjs';

function unwrap(result) {
  if (result.error) throw new Error('Não foi possível consultar o serviço.');
  return result.data;
}

const teacherOnly = async api => {
  if ((await api.getAccess()).status !== 'professor') throw new Error('Acesso indisponível.');
};
const materialMetadata = (data, extra = {}) => ({
  titulo: data.title, tipo: data.type, disciplina: data.subject, descricao: data.description,
  data_referencia: data.date, publico: data.audience, tema: data.topic || null, ...extra,
});
const mappedMaterial = row => ({
  id: row.id, title: row.titulo, type: row.tipo, subject: row.disciplina, description: row.descricao,
  date: row.data_referencia, published: row.publicado, objectPath: row.object_path,
  originalName: row.nome_original, audience: row.publico, topic: row.tema,
  studentIds: (row.acessos_materiais || []).map(a => a.aluno_id),
});

export function createPortalApi(client) {
  if (!client) throw new Error('Cliente de autenticação ausente.');
  return {
    async coverage() { return unwrap(await client.rpc("cobertura_resolucoes52")); },
    async individualAccess(studentId, change = {}) {
      const { data, error } = await client.rpc('acessos_individuais43', {
        p_aluno: studentId, p_recurso: change.resource ?? null,
        p_conceder: change.allow ?? null, p_ate: change.until ?? null, p_modalidade: change.mode ?? null,
      });
      if (error) throw new Error('Não foi possível atualizar os acessos. Confira a data e tente novamente.');
      return data ?? [];
    },
    async admin(action, fields = {}) {
      await teacherOnly(this);
      const { data, error } = await client.functions.invoke('gerenciar-alunos', { body: { action, ...fields } });
      if (error) {
        let detail = error.message || 'Serviço indisponível.';
        try { const body = await error.context?.json(); detail = body?.message || body?.error || detail; } catch { /* response may not contain JSON */ }
        throw new Error(detail);
      }
      return data;
    },
    async listTopics() {
      return unwrap(await client.from('temas_portal')
        .select('id,disciplina,unidade,nome,ordem,aulas_portal(id,titulo,youtube_id,publicado,created_at,ordem,progresso_aulas(concluido),aulas_vistas(aula_id))')
        .order('ordem', { nullsFirst: false }).order('created_at').order('id')).map(topic => ({
        ...topic,
        aulas_portal: topic.aulas_portal.map(lesson => ({
          ...lesson,
          concluido: lesson.progresso_aulas.some(row => row.concluido),
          visto: lesson.aulas_vistas.length > 0,
        })).sort((a, b) => (a.ordem ?? Infinity) - (b.ordem ?? Infinity) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)),
      }));
    },
    async reorderCatalog(ids, { subject = null, topic = null }) {
      return unwrap(await client.rpc('ordenar_catalogo', { p_ids: ids, p_disciplina: subject, p_tema: topic }));
    },
    async setLessonSeen(id, seen) {
      const rows = client.from('aulas_vistas');
      const result = seen
        ? await rows.insert({ aula_id: id })
        : await rows.delete().eq('aula_id', id);
      if (seen && result.error?.code === '23505') return;
      unwrap(result);
    },
    async listLessonComments(id) {
      const comments = [];
      const avatars = this.getCommentAvatars(id);
      const ownership = client.rpc('meus_comentarios', { p_aula: id })
        .then(result => new Set(result.data || []), () => new Set());
      for (let start = 0; ; start += 200) {
        const batch = unwrap(await client.from('comentarios_aulas')
          .select('id,resposta_a,autor_nome,professor,texto,criado_em,imagem,oculto,editado_em')
          .eq('aula_id', id).order('criado_em').order('id').range(start, start + 199));
        comments.push(...batch);
        if (batch.length < 200) break;
      }
      const [photos, ownIds] = await Promise.all([avatars, ownership]);
      for (const item of comments) {
        item.foto = photos.get(item.id);
        item.proprio = ownIds.has(item.id);
      }
      return comments;
    },
    async getCommentAvatars(id) {
      try {
        const { data, error } = await client.rpc('fotos_comentarios', { p_aula: id });
        if (!error) return new Map(data.map(item => [item.comentario_id, item.foto]));
      } catch { /* Comments remain readable if photos are unavailable. */ }
      return new Map();
    },
    async uploadCommentImage(id, file) {
      const { user } = unwrap(await client.auth.getUser());
      const path = `${id}/${user.id}/${crypto.randomUUID()}`;
      unwrap(await client.storage.from('imagens-comentarios').upload(path, file, { contentType: file.type }));
      return path;
    },
    async getCommentImage(path) {
      return unwrap(await client.storage.from('imagens-comentarios').createSignedUrl(path, 300)).signedUrl;
    },
    async postLessonComment(id, text, replyTo, image) {
      const comment = unwrap(await client.from('comentarios_aulas')
        .insert({ aula_id: id, texto: text, resposta_a: replyTo, ...(image ? { imagem: image } : {}) })
        .select('id,resposta_a,autor_nome,professor,texto,criado_em,imagem,oculto,editado_em').single());
      comment.foto = (await this.getCommentAvatars(id)).get(comment.id);
      comment.proprio = true;
      return comment;
    },
    async editLessonComment(id, text) {
      return unwrap(await client.rpc('editar_comentario', { p_id: id, p_texto: text }).single());
    },
    async setCommentHidden(id, hidden) {
      return unwrap(await client.from('comentarios_aulas').update({ oculto: hidden }).eq('id', id).select('id').single());
    },
    async listHiddenComments() {
      const comments = [];
      for (let start = 0; ; start += 200) {
        const batch = unwrap(await client.from('comentarios_aulas')
          .select('id,aula_id,autor_nome,texto').eq('oculto', true).order('id').range(start, start + 199));
        comments.push(...batch);
        if (batch.length < 200) return comments;
      }
    },
    async createTopic(fields) {
      return unwrap(await client.from('temas_portal').insert(fields).select('id,nome').single());
    },
    async createLesson(fields) {
      const result = await client.from('aulas_portal').insert(fields).select('id').single();
      if (result.error?.code === '23505') {
        throw new Error('Este vídeo já está cadastrado neste tema. Reabra o painel para atualizar a lista de videoaulas.');
      }
      return unwrap(result);
    },
    async updateLesson(id, changes) {
      const result = await client.from('aulas_portal').update(changes).eq('id', id).select('id').single();
      if (result.error?.code === '23505') throw new Error('Este vídeo já está cadastrado neste tema.');
      return unwrap(result);
    },
    async deleteLesson(id) {
      return unwrap(await client.from('aulas_portal').delete().eq('id', id).select('id').single());
    },
    async setLessonPublished(id, published) {
      return unwrap(await client.from('aulas_portal').update({ publicado: published }).eq('id', id).select('id').single());
    },
    async saveLessonProgress(id, duration, ranges) {
      return unwrap(await client.rpc('salvar_progresso_aula', { p_aula: id, p_duracao: duration, p_trechos: ranges }));
    },
    async listStudents() { return (await this.admin('listar-alunos')).alunos; },
    async inviteStudent(input) {
      const checked = validateStudent(input);
      if (!checked.ok) throw new Error(Object.values(checked.errors).join(' '));
      return (await this.admin('convidar', { nome: checked.data.name, email: checked.data.email })).aluno;
    },
    async completeEnrollment(input) {
      const checked = validateStudent(input);
      if (!checked.ok) throw new Error(Object.values(checked.errors).join(' '));
      return (await this.admin('completar-matricula', { nome: checked.data.name, email: checked.data.email })).aluno;
    },
    async resendInvite(id) { return (await this.admin('reenviar-convite', { user_id: id })).aluno; },
    async deleteStudent(id) { return this.admin('excluir-aluno', { user_id: id }); },
    async notifyMaterial(studentIds) { return this.admin('notificar-material', { student_ids: studentIds }); },
    async setStudentActive(id, active) { return (await this.admin('definir-ativo', { user_id: id, ativo: active })).aluno; },
    async listTeacherMaterials() {
      await teacherOnly(this);
      const rows = unwrap(await client.from('materiais_privados')
        .select('id,titulo,tipo,disciplina,descricao,data_referencia,publicado,object_path,nome_original,publico,tema,acessos_materiais(aluno_id)'));
      return rows.map(mappedMaterial).sort((a, b) => b.date.localeCompare(a.date));
    },
    async getTeacherMaterial(id) {
      await teacherOnly(this);
      const row = unwrap(await client.from('materiais_privados')
        .select('id,titulo,tipo,disciplina,descricao,data_referencia,publicado,object_path,nome_original,publico,tema,acessos_materiais(aluno_id)')
        .eq('id', id).maybeSingle());
      if (!row) throw new Error('Material indisponível.');
      return mappedMaterial(row);
    },
    async turmas(acao, dados = {}) {
      const { data, error } = await client.rpc('turmas37', { acao, dados });
      if (error) throw Error(error.code === '23505' ? 'Já existe uma turma com esse nome.'
        : error.code === 'P0001' ? error.message : 'Não foi possível atualizar as turmas. Confira sua conexão e atualize.');
      return data;
    },
    async publishMaterial({ metadata, file, studentIds, turma }) {
      await teacherOnly(this);
      const checked = validateMaterial({ ...metadata, studentIds });
      if (!checked.ok) throw new Error(Object.values(checked.errors).join(' '));
      const validFile = await validatePdf(file);
      if (!validFile.ok) throw new Error(Object.values(validFile.errors).join(' '));
      const path = `${crypto.randomUUID()}.pdf`;
      const bucket = client.storage.from('materiais-alunos');
      let rpcOutcome = 'not-started';
      try {
        const upload = await bucket.upload(path, file, { contentType: 'application/pdf', upsert: false });
        if (upload.error) throw upload.error;
        rpcOutcome = 'unknown';
        const fields = materialMetadata(checked.data, { object_path: path, nome_original: file.name, publicado: true });
        const { data, error } = turma
          ? await client.rpc('turmas37', { acao: 'publicar', dados: {
              id: turma.id, versao: turma.versao, alunos: checked.data.studentIds, metadata: fields,
            } })
          : await client.rpc('save_material', { p_id: null, p_metadata: fields, p_student_ids: checked.data.studentIds });
        if (error) {
          // A SQLSTATE from the database confirms the transaction was rejected.
          if (typeof error.code === 'string' && /^(22|23|42|P0)[0-9A-Z]{3}$/.test(error.code)) rpcOutcome = 'sql-rejected';
          throw error;
        }
        return data;
      } catch (cause) {
        const safeToRemove = rpcOutcome !== 'unknown';
        let readback = 'indisponível';
        if (!safeToRemove) {
          // Readback is diagnostic only: an empty snapshot cannot rule out a later commit.
          try {
            const row = unwrap(await client.from('materiais_privados').select('id').eq('object_path', path).maybeSingle());
            readback = row ? 'registro localizado' : 'registro ainda não localizado';
          } catch { /* preserve object on unknown outcome */ }
        }
        if (safeToRemove) {
          try {
            const { error } = await bucket.remove([path]);
            if (error) throw error;
          } catch (cleanupError) { throw new Error(`Falha ao salvar o material: ${cause.message}. A limpeza do arquivo também falhou: ${cleanupError.message}`, { cause }); }
        }
        throw new Error(`Falha ao salvar o material: ${cause.message}${safeToRemove ? '' : `. O estado do arquivo requer conferência pelo professor (${readback})`}`, { cause });
      }
    },
    async updateMaterial(id, { metadata, studentIds }) {
      const current = await this.getTeacherMaterial(id);
      const students = await this.listStudents();
      if (current.studentIds.some(studentId => !students.some(student => student.user_id === studentId && student.ativo))) {
        throw new Error('Reative todos os destinatários atuais antes de editar este material.');
      }
      const checked = validateMaterial({ ...metadata, studentIds });
      if (!checked.ok) throw new Error(Object.values(checked.errors).join(' '));
      const { data, error } = await client.rpc('save_material', {
        p_id: id, p_metadata: materialMetadata(checked.data),
        p_student_ids: checked.data.studentIds,
      });
      if (error) throw new Error('Não foi possível salvar as alterações.', { cause: error });
      return data;
    },
    async setMaterialPublished(id, published) {
      if (typeof published !== 'boolean') throw new Error('Estado inválido.');
      await teacherOnly(this);
      const row = unwrap(await client.from('materiais_privados')
        .update({ publicado: published }).eq('id', id).select('id').maybeSingle());
      if (!row) throw new Error('Material indisponível.');
      return row.id;
    },
    async getAccess() {
      const { data, error } = await client.auth.getUser();
      if (error || !data?.user) return { status: 'sem-acesso' };
      const professor = unwrap(await client.from('professores').select('user_id').eq('user_id', data.user.id).maybeSingle());
      if (professor) return { status: 'professor' };
      const aluno = unwrap(await client.from('alunos').select('nome,ativo').eq('user_id', data.user.id).maybeSingle());
      if (!aluno) return { status: 'sem-acesso' };
      const identity = { name: aluno.nome, studentId: data.user.id };
      const billing = unwrap(await client.rpc('meu_status_mensalidade'));
      if (!billing?.habilitada && !billing?.tem_faturas) {
        return { status: aluno.ativo ? 'aluno' : 'inativo', ...identity };
      }
      return {
        status: aluno.ativo && (!billing.habilitada || billing.acesso_valido) ? 'aluno' : 'mensalidade',
        ...identity,
        billing: billing.habilitada,
        hasInvoices: billing.tem_faturas,
        ...(billing.somente_enviados ? { somenteEnviados: true } : {}),
        ...(Array.isArray(billing.disciplinas_individuais) ? { individualSubjects: billing.disciplinas_individuais } : {}),
        manualSuspension: !aluno.ativo,
        accessUntil: billing?.acesso_ate,
      };
    },
    async listInvoices() {
      return unwrap(await client.from('mensalidades')
        .select('id,competencia,valor_centavos,vencimento,fatura_url,pago_em,devolvido_centavos,estornado_em,cancelada_em,descricao_avulsa')
        .order('competencia', { ascending: false }));
    },
    async syncPix(student, payload) {
      const { error } = await client.functions.invoke('faturar-mensalidade', { body: { ...payload, aluno_id: student } });
      if (error) throw new Error('Confira o vencimento e atualize pelo Asaas antes de tentar novamente.');
    },
    async billingPlan(student, changes = null) {
      const { data, error } = await client.rpc('painel_pix', { p_aluno: student, p_dados: changes });
      if (error) throw new Error(error.message === 'mes_emitido'
        ? 'Este mês já entrou em emissão. Reabra Pagamentos para atualizar.'
        : 'Não foi possível consultar ou salvar o plano. Confira os dados e tente novamente.');
      return data;
    },
    async issueInvoice(body) {
      await teacherOnly(this);
      const { data, error } = await client.rpc('criar_pix_avulso', {
        p_aluno: body.aluno_id, p_pedido: body.pedido, p_descricao: body.descricao,
        p_valor: body.valor_centavos, p_vencimento: body.vencimento, p_vincular: body.ativar_cobranca,
      });
      if (error?.message === 'aluno_com_plano') throw new Error('Desmarque o vínculo de acesso. Este aluno tem um plano.');
      if (error?.code === '23505') throw new Error('Já existe uma mensalidade para esse mês. Gere uma cobrança independente.');
      if (error) throw new Error('Confira os dados e escolha um vencimento a partir de hoje.');
      return data;
    },
    async listMaterials() {
      const access = await this.getAccess();
      if (access.status !== 'aluno') throw new Error('Acesso indisponível.');
      const rows = unwrap(await client.from('materiais_privados')
        .select('id,titulo,tipo,disciplina,descricao,data_referencia,created_at,publico,tema'));
      return rows.map(m => ({
        id: m.id, title: m.titulo, type: m.tipo, subject: m.disciplina, description: m.descricao,
        date: m.data_referencia, createdAt: m.created_at, audience: m.publico, topic: m.tema,
      })).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
    },
    async downloadMaterial(id) {
      const access = await this.getAccess();
      if (access.status !== 'aluno') throw new Error('Acesso indisponível.');
      const { data, error } = await client.functions.invoke('baixar-material', { body: { id } });
      if (error || !(data instanceof Blob)) throw new Error('Material indisponível.');
      return new Blob([data], { type: 'application/pdf' });
    },
  };
}

export const getAccess = async () => createPortalApi(await getClient()).getAccess();
export const listMaterials = async () => createPortalApi(await getClient()).listMaterials();
export const downloadMaterial = async id => createPortalApi(await getClient()).downloadMaterial(id);
