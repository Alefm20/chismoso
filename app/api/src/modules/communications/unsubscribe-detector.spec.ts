import { describe, expect, it } from 'vitest';
import { detectUnsubscribe, ownText } from './unsubscribe-detector.js';

const yes = (body: string) => expect(detectUnsubscribe(body).matched, body).toBe(true);
const no = (body: string) => expect(detectUnsubscribe(body).matched, body).toBe(false);

describe('detectUnsubscribe · lista cerrada (AC7)', () => {
  it('español', () => {
    yes('BAJA');
    yes('Por favor, BAJA.');
    yes('Quiero darme de baja de su lista');
    yes('Gracias, pero no me escriba más.');
    yes('No me escribáis más, por favor');
    yes('No me escribas más');
    yes('No deseo recibir más correos');
    yes('Les ruego eliminarme de su lista de correo');
    yes('Eliminen mi correo de sus listas');
    yes('Dejen de escribirme');
    yes('No vuelvan a contactarme');
    yes('Cancele mi suscripción');
  });

  it('inglés', () => {
    yes('Please unsubscribe me');
    yes('Remove me from your list');
    yes('stop emailing me');
    yes('Do not contact me again');
    yes("Don't email me");
    yes('I want to opt out');
  });

  it('insensible a mayúsculas y tildes', () => {
    yes('NO ME ESCRIBAIS MAS');
    yes('Darme De Baja');
  });

  it('respuestas normales no cuentan', () => {
    no('Hola, gracias por tu correo. Podemos hablar el martes.');
    no('Me interesa; la tarifa es baja pero negociable.');
    no('Nunca me escribió nadie de RR. HH. hasta ahora.');
    no('Te envío el CV adjunto, no dudes en escribirme.');
    no('');
  });

  // Decisión: preferimos falsos positivos reversibles (se quita en Configuración y queda
  // notificado) a seguir escribiendo a quien pidió que no.
  it('falso positivo aceptado: «no me escribas más tarde que…» cuenta como baja', () => {
    yes('Por favor no me escribas más tarde que las 18:00');
  });

  it('la palabra baja suelta, en minúscula y en frase, no cuenta; sola como respuesta sí', () => {
    no('Estoy de baja médica hasta el lunes');
    yes('baja');
  });
});

describe('detectUnsubscribe · solo el texto propio, no la cita', () => {
  it('ignora las líneas citadas con «>»', () => {
    no('Gracias, lo reviso.\n\n> Si no deseas recibir más correos míos, responde BAJA.\n> Un saludo');
  });

  it('ignora el bloque tras «El … escribió:» (cliente en español)', () => {
    no('Perfecto, hablamos.\n\nEl lun, 3 nov 2026 a las 10:00, Ana <ana@x.com> escribió:\nSi no deseas recibir más correos míos, responde BAJA.');
  });

  it('ignora el bloque tras «On … wrote:» aunque la línea esté partida en dos', () => {
    no('Sounds good.\n\nOn Mon, Nov 3, 2026 at 10:00 AM Ana\n<ana@x.com> wrote:\nReply UNSUBSCRIBE to stop. Do not contact me is not here');
  });

  it('ignora «-----Original Message-----»', () => {
    no('Ok.\n-----Original Message-----\nunsubscribe');
  });

  it('pero detecta la baja escrita encima de la cita', () => {
    yes('BAJA\n\nEl lun, 3 nov 2026, Ana <ana@x.com> escribió:\n> Hola');
    yes('No me escriba más.\n> Hola, soy Ana');
  });

  it('ownText quita citas y lo que sigue', () => {
    expect(ownText('Hola\n> citado\nEl lunes, X escribió:\nviejo').trim()).toBe('Hola');
  });
});

describe('detectUnsubscribe · citas reales de clientes de correo y nuestra propia línea', () => {
  const LINE = 'Si no deseas recibir más correos míos, responde con la palabra BAJA y no volveré a escribirte.';
  const ours = `Hola, me interesa el puesto de backend.\n\n${LINE}`;
  const detect = (body: string) => detectUnsubscribe(body, { unsubscribeLines: [LINE] }).matched;

  it('Outlook en español', () => {
    const body = `Gracias, me interesa. Hablamos el martes.\n\n________________________________\nDe: Alejandro <me@gmail.com>\nEnviado: lunes, 3 de noviembre de 2026 10:00\nPara: Ana <ana@acme.com>\nAsunto: Backend\n\n${ours}`;
    expect(detect(body)).toBe(false);
  });

  it('Outlook en inglés', () => {
    const body = `Sounds good, thanks.\n\nFrom: Alejandro <me@gmail.com>\nSent: Monday, November 3, 2026 10:00 AM\nTo: Ana <ana@acme.com>\nSubject: Backend\n\n${ours}`;
    expect(detect(body)).toBe(false);
  });

  it('Outlook con «Fecha:» y «Date:»', () => {
    expect(detect(`Ok.\n\nDe: A <a@x.com>\nFecha: 3 nov 2026\nPara: B <b@x.com>\n\n${ours}`)).toBe(false);
    expect(detect(`Ok.\n\nFrom: A <a@x.com>\nDate: 3 Nov 2026\nTo: B <b@x.com>\n\n${ours}`)).toBe(false);
  });

  it('«-----Mensaje original-----» y separador de guiones', () => {
    expect(detect(`Vale.\n\n-----Mensaje original-----\n${ours}`)).toBe(false);
    expect(detect(`Vale.\n\n----------\n${ours}`)).toBe(false);
  });

  it('Apple Mail (varias líneas de cabecera de cita) y Gmail móvil (línea partida en tres)', () => {
    expect(detect(`Perfecto.\n\nEl 3 nov 2026, a las 10:00, Alejandro <me@gmail.com> escribió:\n\n${ours}`)).toBe(false);
    expect(detect(`Perfecto.\n\nEl lun, 3 nov 2026 a las 10:00,\nAlejandro <me@gmail.com>\nescribió:\n\n${ours}`)).toBe(false);
    expect(detect(`Great.\n\nOn Mon, Nov 3, 2026 at 10:00 AM Alejandro\n<me@gmail.com> wrote:\n\n${ours}`)).toBe(false);
  });

  it('francés y alemán, y sin dos puntos', () => {
    expect(detect(`Merci.\n\nLe 3 nov. 2026 à 10:00, Alejandro <me@gmail.com> a écrit :\n${ours}`)).toBe(false);
    expect(detect(`Danke.\n\nAm 03.11.2026 um 10:00 schrieb Alejandro <me@gmail.com>:\n${ours}`)).toBe(false);
    expect(detect(`Perfecto.\n\nEl 3 nov 2026, a las 10:00, Alejandro <me@gmail.com> escribió\n${ours}`)).toBe(false);
  });

  it('nuestra línea de baja pegada sin marcas de cita (con saltos distintos) tampoco cuenta', () => {
    expect(detect(`Gracias.\n\n${LINE.replace(', responde', ',\nresponde')}`)).toBe(false);
    // y una línea antigua pasada en la lista
    const old = 'Responde BAJA para no recibir más.';
    expect(detectUnsubscribe(`Gracias.\n${old}`, { unsubscribeLines: [LINE, old] }).matched).toBe(false);
  });

  it('BAJA escrito por el contacto encima de la cita sí cuenta', () => {
    expect(detect(`BAJA\n\n________________________________\nDe: A <a@x.com>\nEnviado: lunes\nPara: B <b@x.com>\n\n${ours}`)).toBe(true);
    expect(detect(`Por favor, BAJA.\n\nEl lun, 3 nov 2026 a las 10:00,\nAlejandro <me@gmail.com>\nescribió:\n\n${ours}`)).toBe(true);
    expect(detect(`Darme de baja, gracias\n\n${ours}`)).toBe(true);
  });

  it('un «De:» suelto en el texto propio (sin Enviado/Para después) no corta', () => {
    expect(detect('De: parte mía, no me escribáis más')).toBe(true);
  });
});
