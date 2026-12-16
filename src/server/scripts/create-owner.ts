import '../config.js';
import { hashPassword } from '../auth.js';
import { one, pool, tx } from '../db.js';
import { audit } from '../audit.js';
import { runMigrations } from '../migrate.js';

/**
 * Create or update the Company Owner account.
 * Usage: OWNER_LOGIN_ID=owner OWNER_MOBILE=98XXXXXXXX OWNER_PASSWORD=... OWNER_NAME="Owner" npm run create-owner
 */
async function main() {
  await runMigrations();
  const loginId = (process.env.OWNER_LOGIN_ID || '').trim().toLowerCase();
  const mobileRaw = (process.env.OWNER_MOBILE || '').replace(/\D/g, '');
  const mobile = mobileRaw.startsWith('91') && mobileRaw.length === 12 ? mobileRaw.slice(2) : mobileRaw;
  const password = process.env.OWNER_PASSWORD || '';
  const name = (process.env.OWNER_NAME || 'Company Owner').trim();

  if (!/^[a-z0-9][a-z0-9._-]{3,49}$/.test(loginId)) throw new Error('OWNER_LOGIN_ID must be 4-50 characters (letters, numbers, . _ -)');
  if (!/^[6-9]\d{9}$/.test(mobile)) throw new Error('OWNER_MOBILE must be a valid 10-digit Indian mobile number');
  if (!/^(?=.*[A-Za-z])(?=.*\d).{8,72}$/.test(password)) throw new Error('OWNER_PASSWORD must be at least 8 characters and include a letter and a number');

  const hash = await hashPassword(password);
  await tx(null, async (c) => {
    const existingOwner = await one<any>(c, `SELECT * FROM users WHERE role = 'OWNER' LIMIT 1 FOR UPDATE`);
    if (existingOwner) {
      await c.query(
        `UPDATE users SET login_id=$1, mobile=$2, full_name=$3, password_hash=$4, status='ACTIVE', mobile_verified=true, must_set_password=false WHERE id=$5`,
        [loginId, mobile, name, hash, existingOwner.id],
      );
      await c.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [existingOwner.id]);
      await c.query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [existingOwner.id]);
      await audit(c, { actorId: existingOwner.id, actorRole: 'OWNER', action: 'OWNER_UPDATED', entityType: 'user', entityId: existingOwner.id, details: { loginId } });
      console.log(`Owner account updated: ${loginId}`);
      return;
    }
    const dupLogin = await one(c, 'SELECT id FROM users WHERE upper(login_id) = upper($1)', [loginId]);
    if (dupLogin) throw new Error('That Login ID is already used by another account');
    const dupMobile = await one(c, 'SELECT id FROM users WHERE mobile = $1', [mobile]);
    if (dupMobile) throw new Error('That mobile number is already used by another account');
    const r = await one<any>(
      c,
      `INSERT INTO users(role, login_id, full_name, mobile, password_hash, status, mobile_verified, preferred_language)
       VALUES ('OWNER',$1,$2,$3,$4,'ACTIVE',true,'en') RETURNING id`,
      [loginId, name, mobile, hash],
    );
    await audit(c, { actorId: r!.id, actorRole: 'OWNER', action: 'OWNER_CREATED', entityType: 'user', entityId: r!.id, details: { loginId } });
    console.log(`Owner account created: ${loginId}`);
  });
  await pool.end();
}

main().catch(async (err) => {
  console.error(err.message);
  await pool.end().catch(() => undefined);
  process.exit(1);
});
