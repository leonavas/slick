const has = (binding, ...names) => names.every((name) => typeof binding?.[name] === 'function')

function createDb(binding) {
  if (has(binding, 'get', 'all', 'run')) return binding
  if (!has(binding, 'prepare')) return undefined
  const stmt = (sql, params) => {
    const q = binding.prepare(sql)
    const args = params.length === 1 && Array.isArray(params[0]) ? params[0] : params
    return args.length ? q.bind(...args) : q
  }
  return {
    async get(sql, ...params) {
      return (await stmt(sql, params).first()) ?? null
    },
    async all(sql, ...params) {
      const res = await stmt(sql, params).all()
      return Array.isArray(res) ? res : (res?.results ?? [])
    },
    async run(sql, ...params) {
      return stmt(sql, params).run()
    },
  }
}

function createKv(binding) {
  if (has(binding, 'get', 'put', 'delete')) return binding
  if (has(binding, 'get', 'put', 'del')) {
    return {
      get: (key, opts) => binding.get(key, opts),
      put: (key, value, opts) => binding.put(key, value, opts),
      delete: (key) => binding.del(key),
    }
  }
  return undefined
}

function createFiles(binding) {
  return has(binding, 'get', 'put', 'delete') ? binding : undefined
}

export function createPlatform(env) {
  return {
    db: createDb(env?.DB),
    kv: createKv(env?.KV),
    files: createFiles(env?.FILES ?? env?.BUCKET),
  }
}
