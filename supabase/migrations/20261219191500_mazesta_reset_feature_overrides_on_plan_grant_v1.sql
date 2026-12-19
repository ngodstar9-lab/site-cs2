create or replace function public.mazesta_admin_grant_subscription(
  p_user_id uuid,p_plan_code text,p_days integer,p_admin_note text,p_actor_id uuid
)
returns jsonb language plpgsql security definer
set search_path = 'pg_catalog','public','auth'
as $function$
declare new_sub public.subscriptions; cleared_feature_overrides integer := 0;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then raise exception 'service_role_required'; end if;
  if p_user_id is null or p_actor_id is null then raise exception 'required_subscription_identity_missing'; end if;
  if p_plan_code is null or p_plan_code not in ('plus','pro','max') then raise exception 'invalid_plan_code'; end if;
  if p_days is null or p_days < 1 or p_days > 366 then raise exception 'invalid_subscription_days'; end if;
  if not exists (select 1 from public.profiles where id=p_user_id) then raise exception 'target_user_not_found'; end if;
  if not exists (select 1 from public.profiles where id=p_actor_id and role='admin') then raise exception 'admin_actor_required'; end if;
  update public.subscriptions set status='cancelled',updated_at=now() where user_id=p_user_id and status='active';
  delete from public.subscription_feature_overrides where user_id=p_user_id;
  get diagnostics cleared_feature_overrides = row_count;
  insert into public.subscriptions(user_id,plan_code,status,starts_at,expires_at,created_by,admin_note)
  values(p_user_id,p_plan_code,'active',now(),now()+make_interval(days=>p_days),p_actor_id,left(coalesce(p_admin_note,''),500))
  returning * into new_sub;
  insert into public.audit_events(actor_id,subject_user_id,action,details)
  values(p_actor_id,p_user_id,'subscription_granted',jsonb_build_object(
    'subscription_id',new_sub.id,'plan_code',new_sub.plan_code,'days',p_days,
    'feature_overrides_cleared',cleared_feature_overrides));
  return jsonb_build_object('id',new_sub.id,'user_id',new_sub.user_id,'plan_code',new_sub.plan_code,
    'status',new_sub.status,'starts_at',new_sub.starts_at,'expires_at',new_sub.expires_at,
    'feature_overrides_cleared',cleared_feature_overrides);
end;$function$;
revoke all on function public.mazesta_admin_grant_subscription(uuid,text,integer,text,uuid) from public,anon,authenticated;
grant execute on function public.mazesta_admin_grant_subscription(uuid,text,integer,text,uuid) to service_role;
