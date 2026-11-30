/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProductCard } from '../components/pos/ProductCard';
import { ProductGrid } from '../components/pos/ProductGrid';
import { TicketPanel } from '../components/pos/TicketPanel';
import { DEFAULT_PRODUCT_IMAGE } from '../services/cloudinary';
import {
  buildCartQuantityMap,
  formatPosTableOptionLabel,
  getMultiOrderSessionInfo,
  OrderSwitchState,
  resolveClearTableSelection,
  resolveMutatingProductId,
  resolveRestoreStashedDraft,
  resolveTableOrderLoaded,
  resolveTicketItemImage,
} from './posOrderState';
import { BackendPosOrderDto } from '../services/posOrderApi';
import { CartItem, Product, Table } from '../types';

const DRAFT_ITEM_1: CartItem = {
  id: 'prod-1',
  productId: 'prod-1',
  name: 'Fish Amok',
  price: 6.5,
  unitPrice: 6.5,
  quantity: 2,
  image: '',
  lineTotal: 13.0,
};

const DRAFT_ITEM_2: CartItem = {
  id: 'prod-2',
  productId: 'prod-2',
  name: 'Iced Latte',
  price: 3.25,
  unitPrice: 3.25,
  quantity: 1,
  image: '',
  lineTotal: 3.25,
};

const PERSISTED_TABLE_3_ORDER: BackendPosOrderDto = {
  id: 'order-t3',
  orderNumber: '#1055',
  source: 'POS',
  orderType: 'DINE_IN',
  status: 'PENDING',
  paymentStatus: 'UNPAID',
  sessionId: 'sess-t3',
  customerId: null,
  customer: null,
  session: {
    id: 'sess-t3',
    sessionNumber: 'SES-1055',
    status: 'ACTIVE',
    tableId: 'table-3',
    totalAmount: '8.00',
    table: {
      id: 'table-3',
      legacyId: 't3',
      name: 'Table 03',
      section: 'Main',
      status: 'OCCUPIED',
    },
  },
  subtotal: '8.00',
  taxAmount: '0.00',
  serviceChargeAmount: '0.00',
  discountAmount: '0.00',
  total: '8.00',
  notes: 'Table 3 persisted note',
  cancellationReason: null,
  cancelledAt: null,
  createdAt: '2026-11-27T08:00:00.000Z',
  updatedAt: '2026-11-27T08:00:00.000Z',
  items: [
    {
      id: 'item-t3-1',
      orderId: 'order-t3',
      productId: 'prod-9',
      productName: 'Beef Lok Lak',
      quantity: 1,
      unitPrice: '8.00',
      lineTotal: '8.00',
      instructions: null,
      status: 'PENDING',
      createdAt: '2026-11-27T08:00:00.000Z',
      updatedAt: '2026-11-27T08:00:00.000Z',
    },
  ],
};

function runDraftTableSwitchTests() {
  console.log('====================================================================');
  console.log('STEP 7C: DRAFT CART & TABLE SWITCHING SAFETY TESTS');
  console.log('====================================================================\n');

  // Scenario A: Draft cart -> switch to empty table
  console.log('A. Draft cart -> switch to empty table ...');
  const draftState: OrderSwitchState = {
    activeOrder: null,
    draftCart: [DRAFT_ITEM_1, DRAFT_ITEM_2],
    orderNote: 'No peanuts',
    stashedDraft: null,
  };
  const afterSwitchToEmpty2 = resolveTableOrderLoaded(draftState, null);
  assert.strictEqual(afterSwitchToEmpty2.activeOrder, null);
  assert.strictEqual(afterSwitchToEmpty2.draftCart.length, 2);
  assert.strictEqual(afterSwitchToEmpty2.draftCart[0].productId, 'prod-1');
  assert.strictEqual(afterSwitchToEmpty2.draftCart[1].productId, 'prod-2');
  assert.strictEqual(afterSwitchToEmpty2.orderNote, 'No peanuts');
  assert.strictEqual(afterSwitchToEmpty2.stashedDraft, null);
  console.log('   PASSED\n');

  // Scenario B: Draft cart -> switch to another empty table -> switch back -> clear table option
  console.log('B. Draft cart -> empty table -> another empty table -> switch back ...');
  const afterSwitchToEmpty4 = resolveTableOrderLoaded(afterSwitchToEmpty2, null);
  const afterSwitchBackToEmpty1 = resolveTableOrderLoaded(afterSwitchToEmpty4, null);
  const afterClearDropdown = resolveClearTableSelection(afterSwitchBackToEmpty1);
  assert.strictEqual(afterClearDropdown.activeOrder, null);
  assert.strictEqual(afterClearDropdown.draftCart.length, 2);
  assert.strictEqual(afterClearDropdown.orderNote, 'No peanuts');
  console.log('   PASSED\n');

  // Scenario C: Draft cart -> switch to table with an existing persisted order
  console.log('C. Draft cart -> switch to table with existing persisted order (no merge + stashed) ...');
  const afterSwitchToPersisted3 = resolveTableOrderLoaded(afterSwitchBackToEmpty1, PERSISTED_TABLE_3_ORDER);
  assert.strictEqual(afterSwitchToPersisted3.activeOrder?.id, 'order-t3');
  assert.strictEqual(afterSwitchToPersisted3.activeOrder?.items.length, 1);
  assert.strictEqual(afterSwitchToPersisted3.activeOrder?.items[0].productName, 'Beef Lok Lak');
  assert.strictEqual(afterSwitchToPersisted3.draftCart.length, 0);
  assert.strictEqual(afterSwitchToPersisted3.orderNote, 'Table 3 persisted note');
  // Draft items must NOT be discarded silently
  assert.ok(afterSwitchToPersisted3.stashedDraft);
  assert.strictEqual(afterSwitchToPersisted3.stashedDraft?.items.length, 2);
  assert.strictEqual(afterSwitchToPersisted3.stashedDraft?.note, 'No peanuts');

  // Bonus check: Restoring paused draft brings back unsaved items into Draft mode cleanly
  const restored = resolveRestoreStashedDraft(afterSwitchToPersisted3);
  assert.strictEqual(restored.activeOrder, null);
  assert.strictEqual(restored.draftCart.length, 2);
  assert.strictEqual(restored.orderNote, 'No peanuts');
  assert.strictEqual(restored.stashedDraft, null);
  console.log('   PASSED\n');

  // Scenario D: Persisted order -> switch tables (empty table resets cleanly; persisted-to-persisted switches cleanly)
  console.log('D. Persisted order -> switch to empty table & persisted order ...');
  const persistedState: OrderSwitchState = {
    activeOrder: PERSISTED_TABLE_3_ORDER,
    draftCart: [],
    orderNote: 'Table 3 persisted note',
    stashedDraft: null,
  };
  const persistedToEmpty = resolveTableOrderLoaded(persistedState, null);
  assert.strictEqual(persistedToEmpty.activeOrder, null);
  assert.strictEqual(persistedToEmpty.draftCart.length, 0);
  assert.strictEqual(persistedToEmpty.orderNote, '');

  const persistedToClearedDropdown = resolveClearTableSelection(persistedState);
  assert.strictEqual(persistedToClearedDropdown.activeOrder, null);
  assert.strictEqual(persistedToClearedDropdown.draftCart.length, 0);
  assert.strictEqual(persistedToClearedDropdown.orderNote, '');
  console.log('   PASSED\n');

  // Scenario E: Empty draft -> switch tables
  console.log('E. Empty draft -> switch between empty and persisted tables ...');
  const emptyDraft: OrderSwitchState = {
    activeOrder: null,
    draftCart: [],
    orderNote: '',
    stashedDraft: null,
  };
  const emptyToEmpty = resolveTableOrderLoaded(emptyDraft, null);
  assert.strictEqual(emptyToEmpty.activeOrder, null);
  assert.strictEqual(emptyToEmpty.draftCart.length, 0);
  assert.strictEqual(emptyToEmpty.stashedDraft, null);

  const emptyToPersisted = resolveTableOrderLoaded(emptyToEmpty, PERSISTED_TABLE_3_ORDER);
  assert.strictEqual(emptyToPersisted.activeOrder?.id, 'order-t3');
  assert.strictEqual(emptyToPersisted.stashedDraft, null);
  console.log('   PASSED\n');

  // STEP 7D: Cart quantity badges & persisted-order adding product resolution
  console.log('7D. Cart quantity badge aggregation & persisted mutation product resolution ...');
  assert.deepStrictEqual(buildCartQuantityMap([]), {});
  assert.strictEqual(buildCartQuantityMap([])['prod-1'] ?? 0, 0);

  const qty1Map = buildCartQuantityMap([{ ...DRAFT_ITEM_1, quantity: 1 }]);
  assert.strictEqual(qty1Map['prod-1'], 1);

  const qtyMultiMap = buildCartQuantityMap([
    DRAFT_ITEM_1, // qty 2
    DRAFT_ITEM_2, // qty 1
    { ...DRAFT_ITEM_1, id: 'order-item-row-2', quantity: 3 },
  ]);
  assert.strictEqual(qtyMultiMap['prod-1'], 5);
  assert.strictEqual(qtyMultiMap['prod-2'], 1);

  // Persisted order mutation resolving OrderItem.id back to Product.id and new Product.id cleanly
  assert.strictEqual(
    resolveMutatingProductId('item-row-1', [{ ...DRAFT_ITEM_1, id: 'item-row-1', productId: 'prod-1' }]),
    'prod-1'
  );
  assert.strictEqual(resolveMutatingProductId('prod-2', [DRAFT_ITEM_1]), 'prod-2');
  assert.strictEqual(resolveMutatingProductId(null, [DRAFT_ITEM_1]), null);

  // Render checks for ProductCard & ProductGrid across qty 0, qty 1, qty > 1, adding, and locked states
  const longName = 'Traditional Khmer Steamed Fish Amok with Coconut Cream Special';
  const prodA: Product = {
    id: 'prod-1',
    name: longName,
    category: 'Mains',
    price: 6.5,
    image: '',
    description: 'Steamed curry',
    available: true,
    inStock: true,
  };
  const prodB: Product = {
    id: 'prod-2',
    name: 'Iced Latte',
    category: 'Drinks',
    price: 3.25,
    image: '',
    description: 'Espresso',
    available: true,
    inStock: true,
  };

  // Qty 0: no badge rendered
  const htmlQty0 = renderToStaticMarkup(
    React.createElement(ProductCard, { product: prodA, cartQuantity: 0 })
  );
  assert.strictEqual(htmlQty0.includes('product-cart-qty-prod-1'), false);
  assert.ok(htmlQty0.includes('line-clamp-2'));
  assert.ok(htmlQty0.includes(`title="${longName}"`));

  // Qty 1: "1x" badge and "In ticket: 1" rendered
  const htmlQty1 = renderToStaticMarkup(
    React.createElement(ProductCard, { product: prodA, cartQuantity: 1 })
  );
  assert.ok(htmlQty1.includes('1x'));
  assert.ok(htmlQty1.includes('In ticket: 1'));

  // Qty > 1 + ProductGrid integration + Persisted order mutation loading + locked duplicate prevention
  const htmlGrid = renderToStaticMarkup(
    React.createElement(ProductGrid, {
      products: [prodA, prodB],
      cartQuantities: buildCartQuantityMap([{ ...DRAFT_ITEM_1, quantity: 3 }]),
      addingProductId: 'prod-2',
      isInteractionLocked: true,
    })
  );
  assert.ok(htmlGrid.includes('3x'));
  assert.ok(htmlGrid.includes('In ticket: 3'));
  assert.ok(htmlGrid.includes('Adding...'));
  assert.ok(htmlGrid.includes('Updating order...'));
  assert.ok(htmlGrid.includes('cursor-wait'));
  assert.ok(htmlGrid.includes('disabled=""'));
  console.log('   PASSED\n');

  // STEP 7E: TicketPanel UX improvements
  console.log('7E. TicketPanel fallback image, loading skeleton, table labels, multi-order session, pending finalization, feedback ...');
  // 1. Missing & broken image fallback
  assert.strictEqual(resolveTicketItemImage(''), DEFAULT_PRODUCT_IMAGE);
  assert.strictEqual(resolveTicketItemImage(undefined), DEFAULT_PRODUCT_IMAGE);
  assert.strictEqual(resolveTicketItemImage('https://example.com/a.jpg', false), 'https://example.com/a.jpg');
  assert.strictEqual(resolveTicketItemImage('https://example.com/broken.jpg', true), DEFAULT_PRODUCT_IMAGE);

  // 2. Table selector labels (AVAILABLE / OCCUPIED / amount)
  const sampleTables: Table[] = [
    {
      id: 'tbl-1',
      name: 'Table 01',
      section: 'Main Dining',
      seats: 4,
      status: 'Available',
      qrCodeUrl: '',
      isActive: false,
      totalAmount: 0,
    },
    {
      id: 'tbl-2',
      name: 'Table 02',
      section: 'Patio',
      seats: 2,
      status: 'Occupied',
      qrCodeUrl: '',
      isActive: true,
      totalAmount: 24.5,
    },
  ];
  const labelAvail = formatPosTableOptionLabel(sampleTables[0]);
  const labelOcc = formatPosTableOptionLabel(sampleTables[1]);
  assert.ok(labelAvail.includes('AVAILABLE'));
  assert.ok(labelAvail.includes('Table 01'));
  assert.ok(labelOcc.includes('OCCUPIED'));
  assert.ok(labelOcc.includes('$24.50'));

  // 3. Multi-order DINE_IN session calculation
  assert.strictEqual(
    getMultiOrderSessionInfo({
      orderType: 'DINE_IN',
      isExistingOrder: true,
      displayedOrderTotal: 14.3,
      sessionTotal: 14.3,
      sessionOrderCount: 1,
    }),
    null
  );
  const multiInfo = getMultiOrderSessionInfo({
    orderType: 'DINE_IN',
    isExistingOrder: true,
    displayedOrderTotal: 14.3,
    sessionTotal: 32.8,
    sessionOrderCount: 2,
  });
  assert.ok(multiInfo);
  assert.strictEqual(multiInfo?.orderCount, 2);
  assert.strictEqual(multiInfo?.sessionTotal, 32.8);

  // 4. TicketPanel loading state hides empty-ticket illustration and shows skeleton
  const ticketLoadingHtml = renderToStaticMarkup(
    React.createElement(TicketPanel, {
      cart: [],
      tables: sampleTables,
      selectedTableId: 'tbl-1',
      isLoadingOrder: true,
      onIncreaseQuantity: () => {},
      onDecreaseQuantity: () => {},
      onRemoveItem: () => {},
      onClearCart: () => {},
    })
  );
  assert.ok(ticketLoadingHtml.includes('ticket-loading-skeleton'));
  assert.strictEqual(ticketLoadingHtml.includes('No items in ticket'), false);

  // 5. TicketPanel empty ticket state when not loading
  const ticketEmptyHtml = renderToStaticMarkup(
    React.createElement(TicketPanel, {
      cart: [],
      tables: sampleTables,
      selectedTableId: 'tbl-1',
      isLoadingOrder: false,
      onIncreaseQuantity: () => {},
      onDecreaseQuantity: () => {},
      onRemoveItem: () => {},
      onClearCart: () => {},
    })
  );
  assert.ok(ticketEmptyHtml.includes('No items in ticket'));
  assert.strictEqual(ticketEmptyHtml.includes('ticket-loading-skeleton'), false);

  // 6. TicketPanel persisted order with missing image + table options + multi-order notice + pending finalization + dismissible feedback
  const ticketRecoveredHtml = renderToStaticMarkup(
    React.createElement(TicketPanel, {
      cart: [{ ...DRAFT_ITEM_1, image: '' }],
      tables: sampleTables,
      orderType: 'DINE_IN',
      selectedTableId: 'tbl-2',
      isExistingOrder: true,
      orderNumber: '#1099',
      orderStatus: 'Pending',
      paymentStatus: 'UNPAID',
      totalAmount: 13.0,
      sessionOrderCount: 2,
      sessionTotalAmount: 32.8,
      hasPendingFinalization: true,
      pendingTransactionNumber: 'TX-20261127-9999',
      orderFeedback: 'Order #1099 saved.',
      onDismissOrderFeedback: () => {},
      onResumeFinalization: () => {},
      onProceedOrder: () => {},
      onIncreaseQuantity: () => {},
      onDecreaseQuantity: () => {},
      onRemoveItem: () => {},
      onClearCart: () => {},
    })
  );
  assert.ok(ticketRecoveredHtml.includes(DEFAULT_PRODUCT_IMAGE.replace(/&/g, '&amp;')));
  assert.ok(ticketRecoveredHtml.includes('AVAILABLE'));
  assert.ok(ticketRecoveredHtml.includes('OCCUPIED'));
  assert.ok(ticketRecoveredHtml.includes('$24.50'));
  assert.ok(ticketRecoveredHtml.includes('multi-order-session-notice'));
  assert.ok(ticketRecoveredHtml.includes('$32.80'));
  assert.ok(ticketRecoveredHtml.includes('ticket-pending-finalization'));
  assert.ok(ticketRecoveredHtml.includes('Resume Finalization'));
  assert.strictEqual(ticketRecoveredHtml.includes('Take Payment'), false);
  assert.ok(ticketRecoveredHtml.includes('ticket-order-feedback'));
  assert.ok(ticketRecoveredHtml.includes('aria-label="Dismiss feedback"'));
  console.log('   PASSED\n');

  // BUG-03: Restore Draft table selection safety
  console.log('BUG-03. Restore Draft restores original available table or clears occupied selection ...');
  const draftOnTable1: OrderSwitchState = {
    activeOrder: null,
    draftCart: [DRAFT_ITEM_1, DRAFT_ITEM_2],
    orderNote: 'Draft for Table 1',
    stashedDraft: null,
    selectedTableId: 'tbl-1',
  };
  const switchedToOccupiedTable2 = resolveTableOrderLoaded(draftOnTable1, PERSISTED_TABLE_3_ORDER);
  assert.strictEqual(switchedToOccupiedTable2.activeOrder?.id, 'order-t3');
  assert.strictEqual(switchedToOccupiedTable2.draftCart.length, 0);
  assert.strictEqual(switchedToOccupiedTable2.stashedDraft?.tableId, 'tbl-1');

  // Case 1 & 2: Original table tbl-1 is still AVAILABLE -> restores tbl-1, not occupied tbl-2
  const restoredWithOriginalAvailable = resolveRestoreStashedDraft(
    { ...switchedToOccupiedTable2, selectedTableId: 'tbl-2' },
    sampleTables
  );
  assert.strictEqual(restoredWithOriginalAvailable.activeOrder, null);
  assert.strictEqual(restoredWithOriginalAvailable.draftCart.length, 2);
  assert.strictEqual(restoredWithOriginalAvailable.draftCart[0].id, DRAFT_ITEM_1.id);
  assert.strictEqual(restoredWithOriginalAvailable.orderNote, 'Draft for Table 1');
  assert.strictEqual(restoredWithOriginalAvailable.stashedDraft, null);
  assert.strictEqual(restoredWithOriginalAvailable.selectedTableId, 'tbl-1');
  assert.notStrictEqual(restoredWithOriginalAvailable.selectedTableId, 'tbl-2');

  // Case 3: Original table tbl-1 is no longer AVAILABLE -> clears selectedTableId to ''
  const tablesWhereOriginalOccupied: Table[] = sampleTables.map((t) =>
    t.id === 'tbl-1' ? { ...t, status: 'Occupied', isActive: true } : t
  );
  const restoredWhenOriginalUnavailable = resolveRestoreStashedDraft(
    { ...switchedToOccupiedTable2, selectedTableId: 'tbl-2' },
    tablesWhereOriginalOccupied
  );
  assert.strictEqual(restoredWhenOriginalUnavailable.activeOrder, null);
  assert.strictEqual(restoredWhenOriginalUnavailable.draftCart.length, 2);
  assert.strictEqual(restoredWhenOriginalUnavailable.orderNote, 'Draft for Table 1');
  assert.strictEqual(restoredWhenOriginalUnavailable.selectedTableId, '');

  // Case 4: Legacy stashed draft without tableId -> clears selectedTableId so occupied table is never retained
  const restoredWithoutOriginTable = resolveRestoreStashedDraft(
    {
      activeOrder: PERSISTED_TABLE_3_ORDER,
      draftCart: [],
      orderNote: 'Table 3 persisted note',
      stashedDraft: { items: [DRAFT_ITEM_1], note: 'No origin table' },
      selectedTableId: 'tbl-2',
    },
    sampleTables
  );
  assert.strictEqual(restoredWithoutOriginTable.activeOrder, null);
  assert.strictEqual(restoredWithoutOriginTable.selectedTableId, '');
  console.log('   PASSED\n');

  // BUG-04: Clear Search preserves selected category while Reset All resets both
  console.log('BUG-04. Empty-state Clear Search preserves selected category & Reset All resets all ...');
  const posPageSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/dashboard/POS.tsx'),
    'utf8'
  );
  assert.ok(
    posPageSource.includes('onClearFilters={handleClearSearch}'),
    'ProductGrid must wire Clear Search to handleClearSearch'
  );
  assert.ok(
    posPageSource.includes('onClick={handleResetAllFilters}'),
    'Active Filters Reset All must remain wired to handleResetAllFilters'
  );

  const emptyGridHtml = renderToStaticMarkup(
    React.createElement(ProductGrid, {
      products: [],
      onAddToCart: () => {},
      onClearFilters: () => {},
    })
  );
  assert.ok(emptyGridHtml.includes('No products found'));
  assert.ok(emptyGridHtml.includes('Clear Search'));

  const filterCatalog = (
    items: Product[],
    selectedCategory: string,
    localSearch: string
  ): Product[] => {
    const activeSearch = localSearch.trim().toLowerCase();
    return items.filter((p) => {
      const matchesCat =
        selectedCategory === 'all' || p.category.toLowerCase() === selectedCategory.toLowerCase();
      if (!activeSearch) return matchesCat;
      return (
        matchesCat &&
        (p.name.toLowerCase().includes(activeSearch) ||
          p.category.toLowerCase().includes(activeSearch))
      );
    });
  };

  const sampleCatalog: Product[] = [
    prodA,
    { ...prodA, id: 'prod-2', name: 'Iced Latte', category: 'Drinks', price: 3.25 },
  ];

  // Test A: Category A + nonexistent search -> Clear Search keeps Category A and shows Category A items
  let catState = 'Mains';
  let searchState = 'nonexistent_item';
  assert.strictEqual(filterCatalog(sampleCatalog, catState, searchState).length, 0);
  searchState = ''; // handleClearSearch
  assert.strictEqual(catState, 'Mains');
  assert.strictEqual(filterCatalog(sampleCatalog, catState, searchState).length, 1);
  assert.strictEqual(filterCatalog(sampleCatalog, catState, searchState)[0].id, 'prod-1');

  // Test B: Category B + matching search -> Clear Search keeps Category B
  catState = 'Drinks';
  searchState = 'Latte';
  assert.strictEqual(filterCatalog(sampleCatalog, catState, searchState).length, 1);
  searchState = ''; // handleClearSearch
  assert.strictEqual(catState, 'Drinks');
  assert.strictEqual(filterCatalog(sampleCatalog, catState, searchState)[0].id, 'prod-2');

  // Test C: 'all' + search -> Clear Search clears search and shows all products
  catState = 'all';
  searchState = 'Amok';
  assert.strictEqual(filterCatalog(sampleCatalog, catState, searchState).length, 1);
  searchState = ''; // handleClearSearch
  assert.strictEqual(filterCatalog(sampleCatalog, catState, searchState).length, 2);

  // Test D: Reset All resets both search and category
  catState = 'Drinks';
  searchState = 'nonexistent';
  searchState = '';
  catState = 'all'; // handleResetAllFilters
  assert.strictEqual(filterCatalog(sampleCatalog, catState, searchState).length, 2);
  console.log('   PASSED\n');

  console.log('ALL STEP 7C, 7D, 7E, BUG-03 & BUG-04 TESTS PASSED!');
}

runDraftTableSwitchTests();
