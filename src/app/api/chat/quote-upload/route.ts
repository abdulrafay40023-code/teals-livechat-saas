import { NextRequest, NextResponse } from 'next/server';
import { ensureLivechatSchema, getLivechatPool, storageUpload } from '@/lib/neon-livechat-db';

const BUCKET = 'teals-live-store';
const MAX_FILE_BYTES = 3 * 1024 * 1024; // 3 MB

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 200, headers: CORS_HEADERS });
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get('file');
    if (!file || !(file instanceof File)) {
      return NextResponse.json({ error: 'No artwork file provided.' }, { status: 400, headers: CORS_HEADERS });
    }

    if (file.size <= 0) {
      return NextResponse.json({ error: 'Uploaded file is empty.' }, { status: 400, headers: CORS_HEADERS });
    }

    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json({ error: 'File exceeds 3 MB size limit.' }, { status: 413, headers: CORS_HEADERS });
    }

    const originalName = (file.name || 'artwork').trim();
    const safeName = originalName.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80) || 'artwork.bin';
    const uniquePath = `quote-files/${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${safeName}`;
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const contentType = (file.type || 'application/octet-stream').trim();

    const uploadRes = await storageUpload(BUCKET, uniquePath, buffer, { contentType });
    if (uploadRes.error) {
      return NextResponse.json({ error: uploadRes.error.message || 'Upload failed' }, { status: 500, headers: CORS_HEADERS });
    }

    const relativeUrl = `/api/chat/quote-upload?path=${encodeURIComponent(uniquePath)}`;
    const proto = req.headers.get('x-forwarded-proto') || 'https';
    const host = req.headers.get('host');
    const origin = host ? `${proto}://${host}` : 'https://teals-livechat-saas-seven.vercel.app';

    return NextResponse.json(
      {
        success: true,
        path: uniquePath,
        fileName: originalName,
        contentType,
        size: file.size,
        url: relativeUrl,
        publicUrl: `${origin}${relativeUrl}`,
      },
      { headers: CORS_HEADERS }
    );
  } catch (err: unknown) {
    console.error('[QUOTE_UPLOAD_POST_ERR]', err);
    const message = err instanceof Error ? err.message : 'Artwork upload failed';
    return NextResponse.json({ error: message }, { status: 500, headers: CORS_HEADERS });
  }
}

export async function GET(req: NextRequest) {
  try {
    const filePath = (req.nextUrl.searchParams.get('path') || '').replace(/^\/+/, '');
    if (!filePath || !filePath.startsWith('quote-files/') || filePath.includes('..')) {
      return NextResponse.json({ error: 'Invalid file path' }, { status: 400, headers: CORS_HEADERS });
    }

    await ensureLivechatSchema();
    const pool = getLivechatPool();
    const res = await pool.query(
      `SELECT content_type, data FROM public.livechat_storage WHERE bucket = $1 AND path = $2 LIMIT 1`,
      [BUCKET, filePath]
    );

    if (!res.rows.length) {
      return NextResponse.json({ error: 'File not found' }, { status: 404, headers: CORS_HEADERS });
    }

    const row = res.rows[0];
    const contentType = String(row.content_type || 'application/octet-stream');
    const buf: Buffer = row.data;
    const rawFilename = filePath.split('/').pop()?.replace(/^\d+_[a-z0-9]+_/, '') || 'artwork';
    const safeDownloadName = rawFilename.replace(/"/g, '');
    const isSafeInlineImage = /^image\/(png|jpeg|jpg|webp|gif)$/i.test(contentType);

    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': contentType,
        'Content-Disposition': `${isSafeInlineImage ? 'inline' : 'attachment'}; filename="${safeDownloadName}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  } catch (err: unknown) {
    console.error('[QUOTE_UPLOAD_GET_ERR]', err);
    return NextResponse.json({ error: 'Failed to retrieve file' }, { status: 500, headers: CORS_HEADERS });
  }
}
