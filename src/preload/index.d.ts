import type { CatApi } from './index'

declare global {
  interface Window {
    cat: CatApi
  }
}
