import { safeStorage } from 'electron'
import type { SecretCipher } from './settings-store'

export class SafeStorageCipher implements SecretCipher {
  isAvailable(): boolean {
    return safeStorage.isEncryptionAvailable()
  }

  encrypt(plainText: string): string {
    return safeStorage.encryptString(plainText).toString('base64')
  }

  decrypt(cipherText: string): string | null {
    try {
      return safeStorage.decryptString(Buffer.from(cipherText, 'base64'))
    } catch {
      return null
    }
  }
}
