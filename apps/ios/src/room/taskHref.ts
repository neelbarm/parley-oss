// Ownership: The task page's address, in one place. The route is typed by the router's generated types, which a fresh route has
// not reached yet, so the object is cast once here.
export function taskHref(id: string, query: Record<string, string> = {}): never {
  return { pathname: "/task/[id]", params: { id, ...query } } as never;
}
export function newTaskHref(query: Record<string, string> = {}): never {
  return { pathname: "/new-task", params: query } as never;
}
