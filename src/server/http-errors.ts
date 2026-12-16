export function badRequest(message: string): never {
  throw new Response(message, { status: 400 });
}

export function notFound(message: string): never {
  throw new Response(message, { status: 404 });
}

export function conflict(message: string): never {
  throw new Response(message, { status: 409 });
}
