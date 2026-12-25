import { pool } from "../../packages/db/index";

export async function cleanup() {
  await pool().query("DELETE FROM auth_flows WHERE expires_at<now()");
  await pool().query(`DELETE FROM mcp_refresh_tokens t USING access_grants g
    WHERE t.grant_id=g.id AND (g.revoked_at IS NOT NULL OR g.refresh_until<=now())`);
  await pool().query("DELETE FROM rate_limits WHERE reset_at<now()");
  await pool().query("DELETE FROM worker_heartbeats WHERE last_seen_at<now()-interval '1 day'");
  await pool().query("DELETE FROM webhook_events WHERE received_at<now()-interval '30 days'");
  return false;
}
// Rejected requests and replay records would otherwise grow for as long as someone keeps trying.
// Successful actions and revocations stay in the access history. Small batches always finish
// within the time limit of a statement, however long the backlog is.
const batch = 5000;
export async function prune() {
  const old = "created_at<now()-interval '90 days'";
  const events = await pool().query(
    `DELETE FROM audit_events WHERE ctid=ANY(ARRAY(
      SELECT ctid FROM audit_events WHERE outcome NOT IN ('success','revoked') AND ${old} LIMIT ${batch}))`,
  );
  const requests = await pool().query(
    `DELETE FROM request_keys WHERE ctid=ANY(ARRAY(SELECT ctid FROM request_keys WHERE ${old} LIMIT ${batch}))`,
  );
  return events.rowCount === batch || requests.rowCount === batch;
}
