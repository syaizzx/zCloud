function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export function accountMail(title: string, intro: string, link: string, action: string, expiration: string,
  note = 'Jika Anda tidak meminta ini, abaikan email ini. Jangan bagikan tautan ini kepada siapa pun.') {
  const url = escapeHtml(link);
  return {
    text: [title, intro, action, link, expiration, note].join('\n\n'),
    html: `<!doctype html><html lang="id"><body style="margin:0;background:#f3f6fa;color:#10213b;font:16px/1.6 Arial,sans-serif">
      <div style="max-width:520px;margin:24px auto;background:white;border:1px solid #dce5f1;border-radius:14px;padding:28px">
        <strong style="font-size:20px;color:#1948c8">zCloud</strong>
        <h1 style="font-size:24px;line-height:1.3;margin:24px 0 12px">${escapeHtml(title)}</h1>
        <p>${escapeHtml(intro)}</p>
        <a href="${url}" style="display:inline-block;background:#1948c8;color:white;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:bold">${escapeHtml(action)}</a>
        <p style="font-size:14px">${escapeHtml(expiration)}</p>
        <p style="color:#475569;font-size:13px;border-top:1px solid #dce5f1;padding-top:16px">Jika tombol tidak berfungsi, salin tautan berikut ke browser Anda.<br>
          <a style="word-break:break-all;color:#1948c8" href="${url}">${url}</a></p>
        <p style="font-size:13px;color:#475569">${escapeHtml(note)}</p>
      </div></body></html>`,
  };
}
