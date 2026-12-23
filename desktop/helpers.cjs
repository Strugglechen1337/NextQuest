const os = require('node:os');
// Virtuelle Adapter und VPNs sind vom Handy aus nicht erreichbar und werden nur im Notfall genommen.
const VIRTUAL = /vethernet|hyper-v|wsl|virtualbox|vmware|vmnet|docker|tailscale|zerotier|wireguard|openvpn|nordlynx|hamachi|vpn|\btap\b|\btun\b|loopback|bluetooth/i;
function score(name, address) {
  let points = address.startsWith('192.168.') ? 3 : address.startsWith('10.') ? 2 : /^172\.(1[6-9]|2\d|3[01])\./.test(address) ? 1 : 0;
  if (/wlan|wi-?fi|ethernet|\blan\b/i.test(name)) points += 4;
  if (VIRTUAL.test(name)) points -= 100;
  if (address.startsWith('192.168.56.')) points -= 50; // Standardnetz von VirtualBox, heißt oft nur „Ethernet 2“
  return points;
}
function lanAddress(interfaces = os.networkInterfaces()) {
  let best = null;
  for (const [name, entries] of Object.entries(interfaces)) for (const entry of entries || []) {
    if (entry.family !== 'IPv4' || entry.internal || entry.address.startsWith('169.254.')) continue;
    const points = score(name, entry.address);
    if (!best || points > best.points) best = { address: entry.address, points };
  }
  return best ? best.address : null;
}
function basic(password) { return `Basic ${Buffer.from(`nextquest:${password}`).toString('base64')}`; }
function option(args, name) { const value = args.find(arg => arg.startsWith(`--${name}=`)); return value ? value.slice(name.length + 3) : undefined; }
function launchOptions(args, env) { return { dataDir: option(args, 'data-dir') || env.NEXTQUEST_DATA_DIR, password: env.NEXTQUEST_PASSWORD, screenshot: option(args, 'screenshot'), qrScreenshot: option(args, 'qr-screenshot'), quit: args.includes('--quit') }; }
module.exports = { lanAddress, basic, launchOptions };
