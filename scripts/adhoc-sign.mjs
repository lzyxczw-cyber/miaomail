import { execFileSync } from 'node:child_process'
import path from 'node:path'

/**
 * electron-builder 在 identity: null 时会跳过签名并保留上游损坏的 Electron 签名；
 * 而 identity: "-" 会被当成钥匙串证书名查不到而跳过。
 * 因此通过 afterSign 钩子在 fuses 之后用系统 codesign 执行真正的 ad-hoc（--sign -）签名。
 */
export default async function adhocSign(context) {
  if (context.electronPlatformName !== 'darwin') return
  const appName = context.packager.appInfo.productFilename
  const appPath = path.join(context.appOutDir, `${appName}.app`)
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], {
    stdio: 'inherit'
  })
}
