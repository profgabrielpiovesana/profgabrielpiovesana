begin;

-- A resposta do INSERT verifica os valores da linha nova diretamente.
-- A função de ancestralidade consulta somente respostas já existentes.
alter policy comentarios_visibilidade on public.comentarios_aulas
using (
  (select private.is_professor())
  or (not oculto and (resposta_a is null or private.comentario_visivel(resposta_a)))
);

commit;
