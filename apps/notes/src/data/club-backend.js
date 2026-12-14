/**
 * Club_Space 存储后端。
 *
 * 上游用 `puter.fs` 把笔记写进访问者自己的 Puter 云。这个部署是社团内网的
 * 一台 NAS，所以换成宿主自己的 HTTP 接口 —— 接口形状与 `puterBackend` 完全
 * 一致（`Store` 只认那六个方法 + readURL），差别都在这里吸收掉：
 *
 *  - 路径不再加 `notes/` 前缀。宿主按应用分目录（`data/notes/<userId>/`），
 *    再套一层 `notes/` 只是把同一件事说两遍；
 *  - Puter 的 `getReadURL` 是带时效的签名地址，我们同源直读，直接给
 *    `/api/notes/blob/<path>` —— 预览图片、附件都走它；
 *  - 错误翻成 `isMissing` 认得的形状：宿主用 HTTP 404，上游用 `code`。
 *
 * 不写进 backend.js：那个文件是上游的，保持原样才能 diff 出「谁改了什么」。
 */

/** 宿主接口前缀。与 server/src/routes/notes.ts 成对修改。 */
export const API = '/api/notes';

const isMissing = (err) =>
  err?.status === 404 || /does not exist|not found|no such/i.test(String(err?.message || err || ''));

/** 路径逐段编码：笔记标题会进文件名，中文、空格、`#` 都要能过。 */
const blobUrl = (path) =>
  `${API}/blob/${String(path)
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/')}`;

async function request(url, init = {}) {
  const res = await fetch(url, { credentials: 'same-origin', ...init });
  if (res.status === 404) throw Object.assign(new Error('not found'), { status: 404 });
  if (!res.ok) {
    let message = `notes api ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) message = String(body.error);
    } catch {
      /* 非 JSON 错误体就用状态码 */
    }
    throw Object.assign(new Error(message), { status: res.status });
  }
  return res;
}

export function clubBackend() {
  return {
    kind: 'club',

    async readJSON(path) {
      try {
        const res = await request(blobUrl(path));
        const text = await res.text();
        return text ? JSON.parse(text) : null;
      } catch (err) {
        if (isMissing(err)) return null;
        throw err;
      }
    },

    async writeJSON(path, value) {
      await request(blobUrl(path), {
        method: 'PUT',
        headers: { 'content-type': 'application/octet-stream' },
        body: JSON.stringify(value),
      });
    },

    async readBlob(path) {
      try {
        const res = await request(blobUrl(path));
        return await res.blob();
      } catch (err) {
        if (isMissing(err)) return null;
        throw err;
      }
    },

    async writeBlob(path, blob) {
      await request(blobUrl(path), {
        method: 'PUT',
        headers: { 'content-type': 'application/octet-stream' },
        body: blob,
      });
    },

    async remove(path) {
      try {
        await request(blobUrl(path), { method: 'DELETE' });
      } catch (err) {
        if (!isMissing(err)) throw err;
      }
    },

    async list(dir) {
      try {
        const res = await request(`${API}/list?path=${encodeURIComponent(dir)}`);
        const body = await res.json();
        return (body.items || []).map((it) => ({
          name: it.name,
          isDir: Boolean(it.isDir),
          modified: it.modified,
        }));
      } catch (err) {
        if (isMissing(err)) return [];
        throw err;
      }
    },

    /** 同源直读：不需要签名，也不该有过期时间。 */
    async readURL(path) {
      return blobUrl(path);
    },
  };
}

/**
 * 当前登录的人。
 *
 * 返回 `null` 表示"这不是 Club_Space 的部署"，`main.js` 继续走上游原分支。
 */
export async function clubSession() {
  let res;
  try {
    res = await fetch('/api/bootstrap', {
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
    });
  } catch {
    return null;
  }
  if (!res.ok) return null;
  if (!String(res.headers.get('content-type') || '').includes('application/json')) return null;
  const body = await res.json().catch(() => null);
  if (!body || typeof body !== 'object' || !('user' in body)) return null;
  return { user: body.user ?? null };
}
