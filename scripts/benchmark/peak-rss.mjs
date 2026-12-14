import { writeFileSync } from 'node:fs'

process.on('exit', () => {
  writeFileSync(process.env.WOTLK_BENCHMARK_RSS, String(process.resourceUsage().maxRSS), {
    flag: 'wx'
  })
})
