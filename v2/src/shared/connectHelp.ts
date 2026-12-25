// What the setup command can say on the computer running Hermes, and what to do about it. HQ for iPhone
// shows the same list. Text between backticks is something to type.
export const setupProblems: { problem: string; fix: string }[] = [
  {
    problem: '“Hermes isn’t installed”',
    fix: 'Install Hermes on that computer first, then run the command again.',
  },
  {
    problem: '“Hermes didn’t start in the background”',
    fix: 'In a second terminal window, type `hermes gateway run` and press Return. Leave it running, then run the command again in the first one.',
  },
  {
    problem: '“Needs Node.js 20 or newer”',
    fix: 'Update Hermes: type `hermes update` and press Return, then run the command again.',
  },
  {
    problem: '“Tailscale is installed but not signed in”',
    fix: 'Type `sudo tailscale up`, open the link it shows and sign in, then run the command again.',
  },
  {
    problem: '“systemd user services … can’t reach”',
    fix: 'Log in to that computer directly or over SSH as yourself, not with su or sudo, then run the command again.',
  },
  {
    problem: '“Turn on MagicDNS and HTTPS Certificates”',
    fix: 'Open the link it shows, switch both on, then run the command again.',
  },
  {
    problem: '“Restart Hermes now”',
    fix: 'Stop Hermes where you started it (Control C in its window) and start it again the same way. The setup carries on by itself.',
  },
  {
    problem: 'Anything else',
    fix: 'Check the last error and remove any private information before you ask for help.',
  },
]
export const installGuide = 'https://hermesagent.com/docs/getting-started/installation'
