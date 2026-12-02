begin;

grant delete on public.aulas_portal to authenticated;
create policy aulas_exclusao on public.aulas_portal for delete to authenticated
using ((select private.is_professor()));

commit;
