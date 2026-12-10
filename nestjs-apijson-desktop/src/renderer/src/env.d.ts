/// <reference types="vite/client" />

import type { ApijsonDesktopApi, RawDesktopApi } from '@shared/desktop-api'

declare global {
  interface Window {
    apijson: ApijsonDesktopApi
    apijsonRaw?: RawDesktopApi
  }
}

export {}
