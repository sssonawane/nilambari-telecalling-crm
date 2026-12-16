import '../config.js';
import { hashPassword } from '../auth.js';
import { one, pool, tx } from '../db.js';
import { runMigrations } from '../migrate.js';

/**
 * Seed 25 dummy test caller accounts with dummy data (NOT for production).
 * Usage: SEED_CALLER_PASSWORD='Caller@12345' npm run seed-test-callers
 */
async function main() {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_SEED !== '1') {
    throw new Error('Refusing to seed dummy data in production. Set ALLOW_SEED=1 to override.');
  }
  await runMigrations();
  const password = process.env.SEED_CALLER_PASSWORD || (process.env.NODE_ENV === 'production' ? '' : 'Caller@12345');
  if (!/^(?=.*[A-Za-z])(?=.*\d).{8,72}$/.test(password)) throw new Error('SEED_CALLER_PASSWORD must be at least 8 chars with a letter and a number');
  const hash = await hashPassword(password);
  const districts = ['Nashik', 'Pune', 'Mumbai', 'Nagpur', 'Aurangabad', 'Kolhapur', 'Solapur', 'Satara', 'Ahmednagar', 'Jalgaon'];

  const summary = await tx(null, async (c) => {
    const owner = await one<any>(c, `SELECT id FROM users WHERE role IN ('ADMIN','OWNER') ORDER BY role='OWNER' DESC LIMIT 1`);
    let created = 0;
    let skipped = 0;
    for (let i = 1; i <= 25; i++) {
      const mobile = `90000000${String(i).padStart(2, '0')}`;
      const exists = await one(c, 'SELECT id FROM users WHERE mobile = $1', [mobile]);
      if (exists) {
        skipped++;
        continue;
      }
      const seq = await one<{ code: string }>(c, `SELECT 'NIL-CALL-' || lpad(nextval('caller_code_seq')::text, 4, '0') AS code`);
      const u = await one<any>(
        c,
        `INSERT INTO users(role, login_id, full_name, mobile, whatsapp, email, district, taluka, village, address,
                           preferred_language, password_hash, status, mobile_verified, must_set_password, terms_accepted_at, approved_at)
         VALUES ('CALLER',$1,$2,$3,$3,$4,$5,'Test Taluka','Test Village','Test Address', 'mr', $6, 'ACTIVE', true, false, now(), now()) RETURNING id, login_id`,
        [seq!.code, `Test Caller ${String(i).padStart(2, '0')}`, mobile, `caller${i}@example.test`, districts[(i - 1) % districts.length], hash],
      );
      // Dummy lead
      const lead = await one<any>(
        c,
        `INSERT INTO leads(caller_id, customer_name, mobile, mobile_normalized, whatsapp, district, business_name, lead_source, status, notes)
         VALUES ($1,$2,$3,$3,$3,$4,$5,'TEST_SEED',$6,'Dummy test lead') RETURNING id`,
        [u!.id, `Dummy Customer ${i}`, `80000000${String(i).padStart(2, '0')}`, districts[(i - 1) % districts.length], `Dummy Business ${i}`, i % 3 === 0 ? 'HANDED_TO_ADMIN' : 'INTERESTED'],
      );
      // Dummy daily report
      await c.query(
        `INSERT INTO daily_reports(caller_id, report_date, total_calls, answered_calls, not_answered_calls, interested_customers, follow_ups, new_leads, remarks)
         VALUES ($1, CURRENT_DATE, $2, $3, $4, $5, 1, 1, 'Dummy daily report')`,
        [u!.id, 20 + i, 12 + (i % 5), (20 + i) - (12 + (i % 5)), 2 + (i % 3)],
      );
      // Every 3rd caller gets a verified ID and commission, some get a partial payment
      if (i % 3 === 0) {
        const reg = await one<any>(
          c,
          `INSERT INTO id_registrations(customer_name, caller_id, lead_id, payment_status, id_amount, status, official_id_reference, verified_by, verified_at)
           VALUES ($1,$2,$3,'PAID',2100,'VERIFIED',$4,$5, now()) RETURNING id`,
          [`Dummy Customer ${i}`, u!.id, lead!.id, `TEST-REF-${String(i).padStart(3, '0')}`, owner?.id ?? null],
        );
        await c.query(
          `UPDATE leads SET status='ID_SUCCESSFUL', kyc_status='KYC_VERIFIED', kyc_verified_at=now(), kyc_updated_at=now(),
             id_status='ID_SUCCESSFUL', id_application_reference=$2, id_applied_at=now(), id_verified_at=now()
           WHERE id=$1`,
          [lead!.id, `TEST-REF-${String(i).padStart(3, '0')}`],
        );
        await c.query(
          `INSERT INTO commissions(caller_id, id_registration_id, amount, created_by) VALUES ($1,$2,500,$3)`,
          [u!.id, reg!.id, owner?.id ?? null],
        );
        if (i % 6 === 0) {
          const seqNo = await one<{ no: string }>(c, `SELECT 'NIL-PAY-' || lpad(nextval('receipt_no_seq')::text, 6, '0') AS no`);
          await c.query(
            `INSERT INTO payments(receipt_no, caller_id, amount, payment_date, method, utr_reference, remarks, recorded_by)
             VALUES ($1,$2,200,$3,'UPI',$4,'Dummy partial payment',$5)`,
            [seqNo!.no, u!.id, '2026-01-15', `TESTUTR${String(i).padStart(4, '0')}`, owner?.id ?? null],
          );
        }
      }
      created++;
    }
    return { created, skipped };
  });
  console.log(`Seeded test callers: created=${summary.created}, skipped=${summary.skipped}. Password is the SEED_CALLER_PASSWORD value (never printed here).`);
  await pool.end();
}

main().catch(async (err) => {
  console.error(err.message);
  await pool.end().catch(() => undefined);
  process.exit(1);
});
