// Local WebAuthn (Face ID / Fingerprint) + non-extractable AES-GCM wrapper for Secret Safe quick-unlock.
// The real 4-digit Safe passcode is encrypted under a non-extractable CryptoKey held in IndexedDB,
// and decrypted ONLY after platform WebAuthn user verification succeeds, then verified normally against the server.

const DB_NAME = 'duosync_safe_bio_v1';
const STORE_NAME = 'enrollments';

interface SafeBioRecord {
  userId: string;
  credentialId: ArrayBuffer;
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
  key: CryptoKey;
}

function bufferFromString(str: string): ArrayBuffer {
  return new TextEncoder().encode(str).buffer;
}

function stringFromBuffer(buf: ArrayBuffer): string {
  return new TextDecoder().decode(buf);
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(length));
  crypto.getRandomValues(bytes);
  return bytes;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'userId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Could not open biometric storage.'));
  });
}

async function getRecord(userId: string): Promise<SafeBioRecord | null> {
  if (!userId || typeof indexedDB === 'undefined') return null;
  const db = await openDb();
  try {
    return await new Promise<SafeBioRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(userId);
      req.onsuccess = () => resolve((req.result as SafeBioRecord | undefined) ?? null);
      req.onerror = () => reject(req.error || new Error('Could not read biometric storage.'));
    });
  } finally {
    db.close();
  }
}

async function putRecord(record: SafeBioRecord): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(record);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error || new Error('Could not save biometric storage.'));
    });
  } finally {
    db.close();
  }
}

export async function isBiometricSupported(): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !window.isSecureContext ||
    !window.PublicKeyCredential ||
    !window.crypto?.subtle ||
    typeof indexedDB === 'undefined'
  ) {
    return false;
  }
  try {
    if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
      return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    }
    return false;
  } catch {
    return false;
  }
}

export async function hasBiometricEnrollment(userId: string): Promise<boolean> {
  try {
    const rec = await getRecord(userId);
    return Boolean(rec?.credentialId && rec?.ciphertext && rec?.key);
  } catch {
    return false;
  }
}

export async function clearBiometricEnrollment(userId: string): Promise<void> {
  if (!userId || typeof indexedDB === 'undefined') return;
  try {
    const db = await openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const req = store.delete(userId);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
  } catch {
    /* ignore */
  }
}

export async function enrollSafeBiometric(opts: { userId: string; pin: string }): Promise<void> {
  const { userId, pin } = opts;
  if (!/^\d{4}$/.test(pin)) throw new Error('Enter your 4-digit passcode first.');
  if (!(await isBiometricSupported())) {
    throw new Error('Biometrics are not available on this device.');
  }

  const cred = await navigator.credentials.create({
    publicKey: {
      challenge: randomBytes(32),
      rp: { name: 'DuoSync Safe' },
      user: {
        id: new TextEncoder().encode(userId),
        name: `duosync-safe-${userId.slice(0, 8)}`,
        displayName: 'DuoSync Secret Safe',
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'preferred',
      },
      timeout: 60_000,
    },
  });

  if (!cred || !(cred instanceof PublicKeyCredential)) {
    throw new Error('Biometric setup was cancelled.');
  }

  const key = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false, // non-extractable
    ['encrypt', 'decrypt']
  );
  const iv = randomBytes(12);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    bufferFromString(pin)
  );

  await putRecord({
    userId,
    credentialId: cred.rawId.slice(0),
    iv,
    ciphertext,
    key,
  });
}

export async function verifySafeBiometric(userId: string): Promise<string> {
  const rec = await getRecord(userId);
  if (!rec) throw new Error('Biometric unlock is not enabled on this device.');

  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge: randomBytes(32),
      allowCredentials: [
        {
          type: 'public-key',
          id: rec.credentialId,
        },
      ],
      userVerification: 'required',
      timeout: 60_000,
    },
  });

  if (!assertion || !(assertion instanceof PublicKeyCredential)) {
    throw new Error('Biometric unlock was cancelled.');
  }

  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: new Uint8Array(rec.iv) },
    rec.key,
    rec.ciphertext
  );
  const pin = stringFromBuffer(plain);
  if (!/^\d{4}$/.test(pin)) {
    await clearBiometricEnrollment(userId);
    throw new Error('Saved Safe passcode was invalid. Enter your 4-digit PIN.');
  }
  return pin;
}
