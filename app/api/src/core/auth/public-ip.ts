import { BlockList, isIP } from 'node:net';

const internal = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const) {
  internal.addSubnet(net, bits, 'ipv4');
}
for (const [net, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10]] as const) internal.addSubnet(net, bits, 'ipv6');

/**
 * La IP solo identifica a quien se conecta si es pública: una interna es la del
 * servidor web o la del proxy, y la comparten todas las personas.
 */
export function publicIp(ip: string | undefined): string | null {
  const value = ip?.trim().replace(/^::ffff:(?=\d+\.)/i, '') ?? '';
  const family = isIP(value);
  if (!family || internal.check(value, family === 4 ? 'ipv4' : 'ipv6')) return null;
  return value;
}
