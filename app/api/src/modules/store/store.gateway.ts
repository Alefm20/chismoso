/**
 * Lo que Chismoso necesita leer de la tienda, sea cual sea su versión.
 * Solo lectura y sin datos de clientes (RULE-026).
 */
export interface StoreGateway {
  /**
   * Catálogo completo. No lanza si la tienda falla a mitad: devuelve lo leído
   * con `catalog: 'PARTIAL'` y el motivo en `issues`.
   *
   * Un producto que no aparece NO está borrado: puede estar oculto (sale en
   * `hiddenSlugs`) o faltar por una lectura parcial.
   *
   * Un COMBO ausente nunca se da por retirado, tampoco con `catalog:
   * 'COMPLETE'`: la tienda lo quita de la lista cuando uno de sus productos se
   * queda sin existencias, y no aparece en ningún otro sitio.
   */
  readCatalog(options?: StoreReadOptions): Promise<StoreCatalogReading>;
  /** Ficha de un producto por su slug; null si la tienda no lo muestra. */
  readProduct(
    slug: string,
    options?: StoreReadOptions,
  ): Promise<StoreProductDetail | null>;
  readBrands(options?: StoreReadOptions): Promise<StoreList<StoreBrand>>;
  readCategories(options?: StoreReadOptions): Promise<StoreList<StoreCategory>>;
}

export interface StoreReadOptions {
  signal?: AbortSignal;
}

export interface StoreCatalogReading {
  /**
   * COMPLETE solo si se leyó todo lo que la tienda publica. No dice nada de los
   * combos que faltan (ver `readCatalog`) ni de las existencias (`inventory`).
   */
  catalog: 'COMPLETE' | 'PARTIAL';
  /** Existencias y vendidos, que piden cuenta. */
  inventory: 'COMPLETE' | 'PARTIAL' | 'NOT_CONFIGURED';
  issues: StoreIssue[];
  items: StoreItem[];
  /**
   * Slugs de productos, nunca de combos, que la tienda dice no mostrar al
   * público.
   */
  hiddenSlugs: string[];
}

export type StoreItemKind = 'product' | 'combo';

export interface StoreProductDetail {
  /** Único en la tienda: lleva el tipo delante («product:12», «combo:12»). */
  externalId: string;
  kind: StoreItemKind;
  slug: string | null;
  sku: string | null;
  name: string;
  brand: string | null;
  /**
   * Todas las que da la tienda. En un combo, las de sus productos, y solo en el
   * catálogo: su ficha suelta no las trae.
   */
  categories: string[];
}

/** Los importes y cantidades son decimales en texto; null = no se sabe. */
export interface StoreItem extends StoreProductDetail {
  /** Código ISO de la moneda de todos los importes. */
  currency: string;
  /** Precio normal, sin oferta. */
  regularPrice: string | null;
  /** Lo que se paga hoy. null si hay rango o no es fiable. */
  salePrice: string | null;
  /** Variantes con precios distintos: la tienda solo da el mínimo y el máximo. */
  priceRange: { min: string; max: string } | null;
  /** null si no se sabe: la ficha suelta de un producto no lo dice. */
  hasVariants: boolean | null;
  /** Se sabe también sin cuenta; null si la tienda no lo dice, como con variantes. */
  available: boolean | null;
  /** Disponible, ya sin carritos ni pedidos. Puede ser negativo. */
  stock: string | null;
  /** Total acumulado; puede bajar. */
  sold: string | null;
  warnings: StoreWarning[];
}

export type StoreWarning =
  | 'PRICE_MISSING'
  | 'PRICE_ZERO'
  | 'PRICE_INVALID'
  /** No se sabe el precio normal; el de venta puede estar. */
  | 'REGULAR_PRICE_UNKNOWN'
  /** No se pudo comprobar en qué moneda está el importe: queda en null. */
  | 'CURRENCY_UNVERIFIED'
  /** El importe parece estar en otra moneda que la configurada: queda en null. */
  | 'CURRENCY_MISMATCH'
  /**
   * El producto tiene, o puede tener, variantes: el precio que enseña la tienda
   * puede ser el del padre o el de una sola de ellas.
   */
  | 'VARIANT_PRICE_UNVERIFIED'
  /** Un 0 que la tienda también devuelve cuando no puede consultarlo. */
  | 'STOCK_ZERO_UNCERTAIN'
  /**
   * Tiene, o puede tener, variantes, y la tienda no las suma: existencias y
   * vendidos quedan en null.
   */
  | 'VARIANT_STOCK_UNKNOWN'
  /** Faltan o no se pueden leer: quedan en null. */
  | 'STOCK_INVALID'
  | 'SOLD_INVALID';

export type StoreIssueCode =
  | 'CANCELLED'
  | 'TIME_LIMIT'
  | 'PAGE_LIMIT'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'RATE_LIMITED'
  | 'SERVER_ERROR'
  | 'HTTP_ERROR'
  | 'NOT_FOUND'
  | 'REDIRECTED'
  | 'TOO_LARGE'
  | 'INVALID_RESPONSE'
  | 'INVALID_ITEM'
  | 'COUNT_MISMATCH'
  /** Una tienda sin ningún producto es un fallo hasta que se demuestre. */
  | 'EMPTY_CATALOG'
  | 'LOGIN_FAILED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN';

export interface StoreIssue {
  stage: 'list' | 'slugs' | 'inventory' | 'detail';
  code: StoreIssueCode;
  /** Explicación en español, sin credenciales ni contenido de la respuesta. */
  message: string;
}

export interface StoreList<T> {
  items: T[];
  /** Elementos ilegibles que no están en `items`. */
  invalid: number;
}

export interface StoreBrand {
  externalId: string;
  name: string;
}

export interface StoreCategory {
  externalId: string;
  name: string;
  /** Puede no estar en la lista, si la categoría de encima es ilegible. */
  parentExternalId: string | null;
}
