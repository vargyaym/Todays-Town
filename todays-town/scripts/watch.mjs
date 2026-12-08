// Cross-platform replacement for the template's `sh -c '... & ... & wait'` watch script.
// Runs the client and server esbuild watchers side by side and stops both when either exits.
import {spawn} from 'node:child_process'

const children = ['build:client', 'build:server'].map(script =>
  spawn(`npm run ${script} -- --watch=forever`, {
    stdio: 'inherit',
    shell: true,
  }),
)

function stopAll(code = 0) {
  for (const child of children) if (!child.killed) child.kill()
  process.exit(code)
}

for (const child of children) child.on('exit', code => stopAll(code ?? 0))
process.on('SIGINT', () => stopAll(0))
process.on('SIGTERM', () => stopAll(0))
