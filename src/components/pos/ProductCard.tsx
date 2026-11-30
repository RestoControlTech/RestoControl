/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Loader2, Plus } from 'lucide-react';
import { Product } from '../../types';
import { formatPrice } from '../../utils/format';
import { Card, Badge, Button } from '../ui';
import { getOptimizedCloudinaryUrl, DEFAULT_PRODUCT_IMAGE } from '../../services/cloudinary';

export interface ProductCardProps {
  product: Product;
  cartQuantity?: number;
  isAdding?: boolean;
  isInteractionLocked?: boolean;
  onAddToCart?: (product: Product) => void;
  onSelect?: (product: Product) => void;
  className?: string;
}

export const ProductCard: React.FC<ProductCardProps> = ({
  product,
  cartQuantity = 0,
  isAdding = false,
  isInteractionLocked = false,
  onAddToCart,
  onSelect,
  className = '',
}) => {
  const isOutOfStock = product.available === false || product.inStock === false || product.stock === 0;
  const isClickBlocked = isOutOfStock || isAdding || isInteractionLocked;

  const handleAdd = () => {
    if (isClickBlocked) {
      return;
    }
    if (onAddToCart) {
      onAddToCart(product);
    } else if (onSelect) {
      onSelect(product);
    }
  };

  const displayImage =
    getOptimizedCloudinaryUrl(product.image, { width: 340, height: 255, crop: 'fill' }) ||
    DEFAULT_PRODUCT_IMAGE;

  return (
    <Card
      padding="sm"
      hoverEffect={!isClickBlocked}
      onClick={handleAdd}
      className={`flex flex-col justify-between group transition-all duration-200 ${
        isOutOfStock
          ? 'opacity-60 cursor-not-allowed'
          : isAdding
            ? 'ring-2 ring-orange-400/80 border-orange-200 cursor-wait'
            : isInteractionLocked
              ? 'opacity-75 cursor-wait'
              : 'cursor-pointer'
      } ${className}`}
    >
      <div>
        {/* Product Image Box with Badge Overlays */}
        <div className="relative aspect-4/3 rounded-xl overflow-hidden bg-slate-50 mb-2.5">
          <img
            src={displayImage}
            alt={product.name}
            onError={(e) => {
              (e.target as HTMLImageElement).src = DEFAULT_PRODUCT_IMAGE;
            }}
            className={`w-full h-full object-cover transition-transform duration-300 ${
              isClickBlocked ? '' : 'group-hover:scale-105'
            }`}
            loading="lazy"
          />
          {product.badge && (
            <span className="absolute top-2 left-2">
              <Badge variant="orange" size="xs">
                {product.badge}
              </Badge>
            </span>
          )}
          {cartQuantity > 0 && (
            <span
              data-testid={`product-cart-qty-${product.id}`}
              className="absolute top-2 right-2 inline-flex items-center px-2 py-0.5 rounded-full bg-orange-600 text-white text-[10px] font-black shadow-xs ring-2 ring-white tabular-nums"
              title={`${cartQuantity} in current ticket`}
            >
              {cartQuantity}x
            </span>
          )}
          <span className="absolute bottom-1.5 right-1.5 bg-stone-900/75 text-white font-extrabold text-[8px] px-1.5 py-0.5 rounded backdrop-blur-xs">
            {product.category}
          </span>
        </div>

        {/* Product Meta */}
        <div>
          <div className="flex items-start justify-between gap-2 mb-1">
            <h3
              title={product.name}
              className="font-extrabold text-slate-800 text-xs leading-snug line-clamp-2 min-h-[2rem]"
            >
              {product.name}
            </h3>
            <span className="font-black text-slate-900 text-xs shrink-0 tabular-nums">
              {formatPrice(product.price)}
            </span>
          </div>

          {product.jpName && (
            <p className="text-[10px] text-slate-400 font-bold mb-1 leading-none">
              {product.jpName}
            </p>
          )}

          <p className="text-[10px] text-slate-500 line-clamp-2 leading-relaxed mb-2">
            {product.description}
          </p>
        </div>
      </div>

      {/* Stock Footer & Action Button */}
      <div className="flex items-center justify-between border-t border-slate-50 pt-2 mt-auto">
        {isOutOfStock ? (
          <div className="flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
            <span className="text-[9px] font-bold text-red-500">Out of Stock</span>
          </div>
        ) : isAdding ? (
          <span className="text-[10px] font-extrabold text-orange-600">Updating order...</span>
        ) : cartQuantity > 0 ? (
          <span className="text-[10px] font-bold text-orange-600 tabular-nums">
            In ticket: {cartQuantity}
          </span>
        ) : (
          <div />
        )}

        <Button
          variant={isOutOfStock || isInteractionLocked ? 'secondary' : isAdding ? 'primary' : 'subtle-orange'}
          size="xs"
          disabled={isClickBlocked}
          onClick={(e) => {
            e.stopPropagation();
            handleAdd();
          }}
          icon={isAdding ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
        >
          {isAdding ? 'Adding...' : 'Add'}
        </Button>
      </div>
    </Card>
  );
};

export default ProductCard;
