import { describe, expect, it } from 'vitest';
import { detectUnsubscribe } from './unsubscribe-detector.js';
import { htmlToText } from './html-to-text.js';

describe('htmlToText (dato, sin dependencias)', () => {
  it('quita etiquetas, decodifica entidades y respeta saltos de bloque', () => {
    const t = htmlToText('<div>Hola&nbsp;Ana</div><p>Tengo 3 &lt; 5 &amp; &quot;ok&quot; &#241; &#xE1;</p>Linea<br>dos<style>p{color:red}</style><script>alert(1)</script>');
    expect(t).toBe('Hola Ana\nTengo 3 < 5 & "ok" ñ á\nLinea\ndos');
  });

  it('quita blockquote (también anidados) y los bloques de cita de Gmail, Outlook y Apple', () => {
    expect(htmlToText('<p>Gracias</p><blockquote>cita <blockquote>más</blockquote></blockquote><p>Adiós</p>')).toBe('Gracias\nAdiós');
    expect(htmlToText('<div>Vale</div><div class="gmail_quote"><div>On Mon wrote:</div>responde BAJA</div>')).toBe('Vale');
    expect(htmlToText('<div>Vale</div><hr><div id="divRplyFwdMsg"><b>De:</b> A</div><div>BAJA</div>')).toBe('Vale');
    expect(htmlToText('<p>Vale</p><div class="OutlookMessageHeader">De: A</div>BAJA')).toBe('Vale');
  });

  it('un HTML sin text/plain detecta la baja del contacto pero no la cita', () => {
    const own = htmlToText('<div>BAJA por favor</div><blockquote>Responde BAJA para no recibir más</blockquote>');
    expect(detectUnsubscribe(own).matched).toBe(true);
    const quoted = htmlToText('<div>Gracias, hablamos</div><blockquote>Responde BAJA para no recibir más</blockquote>');
    expect(detectUnsubscribe(quoted).matched).toBe(false);
  });

  it('el HTML es dato: no se interpreta nada', () => {
    expect(htmlToText('<img src=x onerror="alert(1)"><a href="javascript:x">enlace</a>')).toBe('enlace');
  });
});
