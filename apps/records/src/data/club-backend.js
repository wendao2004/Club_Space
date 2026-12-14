/**
 * Club_Space 存储后端。
 *
 * 上游用 `puter.fs` 把数据写进访问者自己的 Puter 云。这个部署是社团内网的
 * 一台 NAS，没有也不会去连外部云，所以存储换成宿主自己的 HTTP 接口 ——
 * 文件仍然按「一个人一棵目录树」落盘，只是那棵树在社团服务器上。
 *
 * 接口和 `puterBackend` 是同一份契约（读/写/stat/删/复制/容量），因为
 * `Store` 只认这些方法；差别只有三处，都在这里吸收掉：
 *
 *  - 路径 → URL 段。上游 path 是 `bases/<id>/t/<table>/<n>.json` 这种纯 ASCII
 *    相对路径，但文件名里可能有中文（附件），所以逐段 encodeURIComponent；
 *  - Puter 的时间是秒、错误带 `code`，宿主用毫秒 + HTTP 状态码：统一在
 *    `request()` 里翻成 Store 认得的形状（`isMissing` / `isQuota` 读的就是它）；
 *  - `write` 的 body 可能是字符串也可能是 Blob（附件），原样 PUT，宿主按
 *    字节存 —— 不在这一层做 base64，大附件不该被编码撑大 1/3。
 *
 * 不放进 backend.js：那个文件是上游的，保持原样才能 `git diff` 一眼看出
 * 「上游改了什么 / 我们改了什么」，升级时先 rebase 再看这个文件。
 */
import { isMissing, isQuota } from './backend.js';

/** 宿主接口前缀。与 server/src/routes/records.ts 成对修改。 */
export const API = '/api/records';

/** 一次请求的响应；404 与 413 翻成 Store 认得的错误。 */
async function request(url, init = {}) {
  const res = await fetch(url, { credentials: 'same-origin', ...init });
  if (res.status === 404) {
    const err = new Error('not found');
    err.status = 404;
    throw err;
  }
  if (res.status === 413) {
    const err = new Error('storage limit reached');
    err.status = 413;
    err.code = 'storage_limit_reached';
    throw err;
  }
  if (!res.ok) {
    let message = `records api ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) message = String(body.error);
    } catch {
      /* 错误体不是 JSON 时用状态码兜底 */
    }
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return res;
}

const blobUrl = (path) =>
  `${API}/blob/${String(path)
    .split('/')
    .filter((s) => s && s !== '.')
    .map(encodeURIComponent)
    .join('/')}`;

const numHeader = (res, name) => {
  const v = Number(res.headers.get(name));
  return Number.isFinite(v) && v > 0 ? v : null;
};

/**
 * 宿主文件系统，对应 `puterBackend`。
 *
 * 根目录由服务端按登录用户确定（`data/records/<userId>/`），前端传的永远是
 * 相对路径 —— 越权和目录穿越的判别都在服务端做，客户端不假装自己安全。
 */
export function clubBackend() {
  return {
    kind: 'club',
    async read(path) {
      try {
        const res = await request(blobUrl(path));
        const text = await res.text();
        return { text, modified: numHeader(res, 'x-modified'), size: numHeader(res, 'x-size') };
      } catch (err) {
        if (isMissing(err)) return null;
        throw err;
      }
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
    async write(path, data) {
      const blob = data instanceof Blob ? data : new Blob([data], { type: 'application/json' });
      const res = await request(blobUrl(path), {
        method: 'PUT',
        body: blob,
        // 一律按裸字节提交：宿主只为 application/octet-stream 装了原始正文解析器，
        // 而 blob.type 可能是 image/png 之类的任意值（附件）。类型本身不需要传，
        // 数据表把 `att.type` 记在自己的 schema 里，读出来时前端还会按扩展名兜底。
        headers: { 'content-type': 'application/octet-stream' },
      });
      const body = await res.json().catch(() => null);
      return { modified: body?.modified || Date.now(), size: body?.size ?? blob.size };
    },
    async stat(path) {
      try {
        const res = await request(blobUrl(path), { method: 'HEAD' });
        return { modified: numHeader(res, 'x-modified'), size: numHeader(res, 'x-size') };
      } catch (err) {
        if (isMissing(err)) return null;
        throw err;
      }
    },
    async remove(path) {
      try {
        await request(blobUrl(path), { method: 'DELETE' });
      } catch (err) {
        if (!isMissing(err)) throw err;
      }
    },
    async copy(from, to) {
      await request(`${API}/copy`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ from, to }),
      });
    },
    async space() {
      try {
        const res = await request(`${API}/space`);
        const body = await res.json();
        return body && typeof body.used === 'number' ? body : null;
      } catch {
        return null;
      }
    },
  };
}

/** 小设置（主题之类），对应 `puterKv`。 */
export function clubKv() {
  const url = (key) => `${API}/kv/${encodeURIComponent(key)}`;
  return {
    async get(key) {
      try {
        const res = await request(url(key));
        const body = await res.json();
        return body?.value ?? null;
      } catch (err) {
        if (isMissing(err)) return null;
        return null;
      }
    },
    async set(key, value) {
      await request(url(key), {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ value }),
      });
      return true;
    },
  };
}

/**
 * 当前登录的人。
 *
 * 嵌入宿主时是同源 iframe，会话 cookie 跟着请求走；独立打开也一样。
 * 返回 `null` 表示"这不是 Club_Space 的部署"（接口不存在或返回非 JSON），
 * 那时 `main.js` 继续走上游原来的分支。
 */
export async function clubSession() {
  let res;
  try {
    res = await fetch('/api/bootstrap', { credentials: 'same-origin', headers: { accept: 'application/json' } });
  } catch {
    return null;
  }
  if (!res.ok) return null;
  if (!String(res.headers.get('content-type') || '').includes('application/json')) return null;
  const body = await res.json().catch(() => null);
  if (!body || typeof body !== 'object' || !('user' in body)) return null;
  return { user: body.user ?? null, siteName: body.siteName ?? null };
}

export { isMissing, isQuota };
