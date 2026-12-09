import 'dotenv/config';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { closeDb, initDb, provisionPlatformDeveloperAccount } from './db.ts';
import { generateTotpSecret, validateStrongPassword } from './security.ts';

function parseArgs(): {
  password?: string;
  email?: string;
  enableMfa?: boolean;
  forceRotate?: boolean;
} {
  const args = process.argv.slice(2);
  let password: string | undefined;
  let email: string | undefined;
  let enableMfa = false;
  let forceRotate: boolean | undefined;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--password' && args[i + 1]) {
      password = args[i + 1];
      i += 1;
    } else if (arg === '--email' && args[i + 1]) {
      email = args[i + 1];
      i += 1;
    } else if (arg === '--enable-mfa') {
      enableMfa = true;
    } else if (arg === '--force-rotate') {
      forceRotate = true;
    } else if (arg === '--no-force-rotate') {
      forceRotate = false;
    }
  }

  return { password, email, enableMfa, forceRotate };
}

async function main() {
  const { password: argPassword, email: argEmail, enableMfa, forceRotate } = parseArgs();
  const envPassword = process.env.PLATFORM_DEVELOPER_PASSWORD;
  let password = argPassword ?? (envPassword && envPassword.trim().length > 0 ? envPassword : undefined);
  const email = argEmail || process.env.PLATFORM_DEVELOPER_EMAIL?.trim();
  let mfaSecret = process.env.PLATFORM_DEVELOPER_MFA_SECRET?.trim();

  if (!password) {
    if (!process.stdin.isTTY) {
      throw new Error(
        'Provide PLATFORM_DEVELOPER_PASSWORD in the environment or pass --password in an interactive terminal.'
      );
    }
    const rl = readline.createInterface({ input, output });
    try {
      const entered = await rl.question('Enter strong password for SteveDev (min 10 chars, upper/lower/number/symbol): ');
      password = entered;
    } finally {
      rl.close();
    }
  }

  const pwError = validateStrongPassword(password);
  if (pwError) {
    throw new Error(pwError);
  }

  if (enableMfa && !mfaSecret) {
    mfaSecret = generateTotpSecret();
  }

  const db = await initDb({ autoSeedDemo: false });
  const result = await provisionPlatformDeveloperAccount(db, {
    password,
    email,
    mfaSecret,
    mustChangePassword: forceRotate ?? true,
  });

  await db.run(
    `
    INSERT INTO audit_logs (
      user_id, username_snapshot, user_role_snapshot, action, entity_type, entity_id, context_note
    ) VALUES (?, 'SteveDev', 'PLATFORM_DEVELOPER', ?, 'USER', ?, ?)
    `,
    result.userId,
    result.status === 'created' ? 'PLATFORM_DEV_PROVISIONED' : 'PLATFORM_DEV_ROTATED',
    String(result.userId),
    `Provisioned Platform Developer account via CLI (database: ${db.dialect}, mustChangePassword: ${forceRotate ?? true}).`
  );

  console.log(`SteveDev account ${result.status} cleanly on ${db.dialect} (user id: ${result.userId}, role: PLATFORM_DEVELOPER).`);
  if (mfaSecret) {
    console.log(`TOTP MFA enabled. Secret (store securely in your authenticator, never commit): ${mfaSecret}`);
  }
}

main()
  .catch((err) => {
    console.error('Provisioning failed:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb().catch(() => {});
  });
