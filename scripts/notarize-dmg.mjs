import { execFileSync } from 'node:child_process'

/**
 * afterAllArtifactBuild 钩子：
 * 为生成的 .dmg 安装包执行 Apple 公证与 stapler 票据装订，确保双击挂载拖出无拦截。
 */
export default async function notarizeDmg(buildResult) {
  const skipNotarize =
    process.env.CSC_IDENTITY_AUTO_DISCOVERY === 'false' ||
    process.env.MIAOMAIL_SKIP_NOTARIZE === '1'
  if (skipNotarize) return

  const dmgs = (buildResult.artifactPaths || []).filter((file) =>
    file.toLowerCase().endsWith('.dmg')
  )
  if (dmgs.length === 0) return

  const profile = process.env.MIAOMAIL_NOTARY_PROFILE || 'miaomail-notary'
  for (const dmgPath of dmgs) {
    console.log(`[notarize-dmg] 正在提交 ${dmgPath} 进行 Apple 公证...`)
    execFileSync(
      'xcrun',
      ['notarytool', 'submit', dmgPath, '--keychain-profile', profile, '--wait'],
      { stdio: 'inherit' }
    )
    console.log(`[notarize-dmg] 正在装订公证票据到 ${dmgPath}...`)
    execFileSync('xcrun', ['stapler', 'staple', dmgPath], {
      stdio: 'inherit'
    })
  }
}
