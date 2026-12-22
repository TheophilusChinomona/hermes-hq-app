// Loaded into the real live test command by its tests only. The sandbox allows
// listed ports, so Playwright's debugger ports are fixed here instead of random.
if (process.argv[1]?.endsWith('live-chat.ts')) {
  delete process.env.NODE_OPTIONS
  const { _electron } = require('playwright')
  const launch = _electron.launch.bind(_electron)
  _electron.launch = async (options) => {
    const [inspect, debug] = process.env.HQ_LIVE_TEST_PORTS.split(',')
    const app = await launch({ ...options, args: ['--inspect=127.0.0.1:' + inspect, '--remote-debugging-port=' + debug, ...options.args] })
    if (process.env.HQ_LIVE_TEST_BREAK) {
      // The Dec 22 failure: the guard's code arrives without its name helper.
      const evaluate = app.evaluate.bind(app)
      app.evaluate = (fn, arg) => (typeof fn === 'string' ? Promise.resolve() : evaluate(fn, arg))
    }
    return app
  }
}
