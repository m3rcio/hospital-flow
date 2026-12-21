import type { ComponentType } from 'react';

/** Todas as vistas recebem `ir` para navegar para outra vista. */
export interface PropsVista {
  ir: (id: string) => void;
}
export type Vista = ComponentType<PropsVista>;
