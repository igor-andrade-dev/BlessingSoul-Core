SELECT json_build_object(
  'users', coalesce((SELECT json_agg(u) FROM users u), '[]'::json),
  'prayers', coalesce((SELECT json_agg(p) FROM prayers p), '[]'::json),
  'editorial', coalesce((SELECT json_agg(e) FROM editorial e), '[]'::json),
  'preferences', coalesce((SELECT json_agg(p) FROM preferences p), '[]'::json),
  'audit', coalesce((SELECT json_agg(a) FROM audit a), '[]'::json)
);
