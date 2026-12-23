import { publicIp } from './public-ip.js';

describe('publicIp', () => {
  it('solo da por buena una IP pública', () => {
    for (const ip of ['203.0.113.5', '::ffff:203.0.113.5']) expect(publicIp(ip)).toBe('203.0.113.5');
    expect(publicIp('2001:db8::1')).toBe('2001:db8::1');
    for (const ip of [undefined, '', 'desconocida', '127.0.0.1', '::1', '::ffff:127.0.0.1', '10.1.2.3', '172.18.0.3', '192.168.1.9', 'fd00::1']) {
      expect(publicIp(ip)).toBeNull();
    }
  });
});
