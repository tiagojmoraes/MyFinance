import type { DbDriver } from '../../db/types';
import { NfceDocumentRepo, NfceItemRepo } from '../../repos/misc';
import { TransactionRepo } from '../../repos/finance';
import type { ProductService } from '../ProductService';
import type { PantryService } from '../PantryService';

/** Tudo que as etapas da NFC-e precisam — repositórios + serviços vizinhos. */
export interface NfceContext {
  db: DbDriver;
  documents: NfceDocumentRepo;
  items: NfceItemRepo;
  transactions: TransactionRepo;
  productService: ProductService;
  pantryService: PantryService;
}

export function createNfceContext(
  db: DbDriver,
  productService: ProductService,
  pantryService: PantryService
): NfceContext {
  return {
    db,
    documents: new NfceDocumentRepo(db),
    items: new NfceItemRepo(db),
    transactions: new TransactionRepo(db),
    productService,
    pantryService,
  };
}
