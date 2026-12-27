/** Lê as rotas de um controller Nest com a permissão que cada uma exige (o mesmo metadado que o guard usa). */
import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { REQUIRE_PERMISSION_KEY, type RequiredPermission } from '../modules/access/require-permission.decorator';

export interface RouteInfo {
  controller: string;
  handler: string;
  method: string;
  path: string;
  guards: string[];
  permission: string | null;
}

type Ctor = new (...args: never[]) => object;

export function routesOf(controller: Ctor): RouteInfo[] {
  const base = String(Reflect.getMetadata(PATH_METADATA, controller) ?? '');
  const names = (t: object) => ((Reflect.getMetadata(GUARDS_METADATA, t) ?? []) as { name?: string }[]).map((g) => g.name ?? 'guard');
  return Object.getOwnPropertyNames(controller.prototype)
    .map((handler) => ({ handler, fn: (controller.prototype as Record<string, object>)[handler] }))
    .filter(({ fn }) => typeof fn === 'function' && Reflect.hasMetadata(METHOD_METADATA, fn))
    .map(({ handler, fn }) => {
      const p = (Reflect.getMetadata(REQUIRE_PERMISSION_KEY, fn) ?? Reflect.getMetadata(REQUIRE_PERMISSION_KEY, controller)) as RequiredPermission | undefined;
      const paths = ([] as string[]).concat((Reflect.getMetadata(PATH_METADATA, fn) as string | string[]) ?? '');
      return {
        controller: controller.name,
        handler,
        method: RequestMethod[Reflect.getMetadata(METHOD_METADATA, fn) as number],
        path: `${base}/${paths[0] ?? ''}`.replace(/\/+/g, '/').replace(/\/$/, ''),
        guards: [...names(controller), ...names(fn)],
        permission: p ? `${p.module}:${p.level}` : null,
      };
    });
}
