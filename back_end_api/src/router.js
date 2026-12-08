/**
 * 极简路由表
 * ------------------------------------------------------------------
 * 只支持 `/api/holes/:id` 这种一层通配的路径，够用且没有第三方依赖，
 * 同一份代码在 Node 与 Cloudflare Workers 上行为完全一致。
 */
export function createRouter() {
  /** @type {{method:string, segments:string[], handler:Function}[]} */
  const routes = [];

  function add(method, pattern, handler) {
    routes.push({
      method,
      segments: pattern.split('/').filter(Boolean),
      handler,
    });
  }

  return {
    get: (pattern, handler) => add('GET', pattern, handler),
    post: (pattern, handler) => add('POST', pattern, handler),
    patch: (pattern, handler) => add('PATCH', pattern, handler),
    put: (pattern, handler) => add('PUT', pattern, handler),
    delete: (pattern, handler) => add('DELETE', pattern, handler),
    /**
     * 匹配请求
     * @returns {{handler:Function, params:Record<string,string>}|null}
     */
    match(method, pathname) {
      const parts = pathname.split('/').filter(Boolean);
      for (const route of routes) {
        if (route.method !== method) continue;
        if (route.segments.length !== parts.length) continue;

        const params = {};
        let matched = true;
        for (let i = 0; i < route.segments.length; i += 1) {
          const seg = route.segments[i];
          if (seg.startsWith(':')) {
            params[seg.slice(1)] = decodeURIComponent(parts[i]);
          } else if (seg !== parts[i]) {
            matched = false;
            break;
          }
        }
        if (matched) return { handler: route.handler, params };
      }
      return null;
    },
  };
}
