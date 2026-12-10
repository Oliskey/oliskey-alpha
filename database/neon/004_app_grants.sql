-- Restore the source's effective app role grants after the application schema/data restore.
-- Keep direct identity tables private. Neon Managed Auth remains in neon_auth.
GRANT USAGE ON SCHEMA public, extensions TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA trading TO authenticated, service_role;

-- Public, unauthenticated read-only catalog data (matches source grants).
GRANT SELECT ON public.assets, public.platform_settings, public.promo_codes, public.tasks TO anon;

-- Authenticated users receive SELECT only on the same public/trading tables as the source.
GRANT SELECT ON
  public.accounts,
  public.assets,
  public.funded_interest,
  public.notifications,
  public.payout_methods,
  public.pending_orders,
  public.platform_settings,
  public.profiles,
  public.promo_codes,
  public.quote_ticks,
  public.referral_rewards,
  public.tasks,
  public.trades,
  public.transactions,
  public.user_boosts,
  public.user_tasks
TO authenticated;

GRANT SELECT ON
  trading.commission_invoices,
  trading.exchange_capabilities,
  trading.exchange_providers,
  trading.high_water_marks,
  trading.positions,
  trading.profit_snapshots,
  trading.strategy_allocations,
  trading.strategy_subscriptions,
  trading.subscription_payments,
  trading.trading_orders,
  trading.trading_strategies,
  trading.user_controls
TO authenticated;

-- The backend's service role retains the same full table/sequence access as the source.
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public, trading TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public, trading TO service_role;

-- Public SECURITY DEFINER RPCs are service-role only. The old Supabase schema
-- auto-enable function and auth-user trigger function are intentionally excluded.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;

-- The new signup provisioner is app-owned and callable only by the backend role.
GRANT USAGE ON SCHEMA app_private TO service_role;
REVOKE ALL ON FUNCTION app_private.provision_neon_user(uuid, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.provision_neon_user(uuid, text, text, text, text)
  TO service_role;
