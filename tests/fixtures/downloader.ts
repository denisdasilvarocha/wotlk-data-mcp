import { getDatabase } from '../../src/database.ts'

const [directory, snapshot, asset] = process.argv.slice(2)
globalThis.fetch = async (): Promise<Response> => {
  const body = new ReadableStream({
    start(controller): void {
      controller.enqueue(Buffer.from(asset, 'base64'))
      process.stdin.once('end', () => controller.close())
      process.stdin.resume()
    }
  })
  process.stdout.write('downloading\n')
  return new Response(body)
}
await getDatabase(directory, JSON.parse(snapshot))
