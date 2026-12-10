import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * macOS afterSign 钩子：
 * - 本地免公证模式（CSC_IDENTITY_AUTO_DISCOVERY=false 或 MIAOMAIL_SKIP_NOTARIZE=1）：执行完整的 ad-hoc（--sign -）签名。
 * - 正式分发模式：用 ditto 打包签名后的 .app 并提交 xcrun notarytool 公证，通过后用 xcrun stapler 装订票据。
 */
export default async function notarizeApp(context) {
  if (context.electronPlatformName !== 'darwin') return
  const appName = context.packager.appInfo.productFilename
  const appPath = path.join(context.appOutDir, `${appName}.app`)

  const skipNotarize =
    process.env.CSC_IDENTITY_AUTO_DISCOVERY === 'false' ||
    process.env.MIAOMAIL_SKIP_NOTARIZE === '1'

  if (skipNotarize) {
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], {
      stdio: 'inherit'
    })
    return
  }

  const profile = process.env.MIAOMAIL_NOTARY_PROFILE || 'miaomail-notary'
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'miaomail-notary-'))
  const tmpZip = path.join(tmpDir, 'MiaoMail-notarize.zip')

  try {
    console.log(`[notarize] 正在打包 ${appName}.app 提交 Apple 公证...`)
    execFileSync('ditto', ['-c', '-k', '--keepParent', appPath, tmpZip], {
      stdio: 'inherit'
    })
    execFileSync(
      'xcrun',
      ['notarytool', 'submit', tmpZip, '--keychain-profile', profile, '--wait'],
      { stdio: 'inherit' }
    )
    console.log(`[notarize] 正在装订公证票据到 ${appName}.app...`)
    execFileSync('xcrun', ['stapler', 'staple', appPath], {
      stdio: 'inherit'
    })
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }
}
