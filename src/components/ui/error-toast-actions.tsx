'use client';

import { useState } from 'react';
import { Icons } from '@/components/icons';

type ErrorToastActionsProps = {
  message: string;
  orderCode: string | null;
};

export function ErrorToastActions({ message, orderCode }: ErrorToastActionsProps) {
  const [copied, setCopied] = useState<'message' | 'order' | null>(null);

  const copy = async (value: string, kind: 'message' | 'order') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
      window.setTimeout(() => setCopied(null), 1800);
    } catch {
      setCopied(null);
    }
  };

  const buttonClass =
    'inline-flex h-6 items-center gap-1 rounded border border-white/35 bg-white/10 px-1.5 text-[10px] font-medium text-white hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white';

  return (
    <div className='mt-1 flex flex-wrap gap-1.5'>
      <button
        type='button'
        className={buttonClass}
        aria-label='Sao chép nội dung lỗi'
        onClick={() => void copy(message, 'message')}
      >
        <Icons.copy className='size-3' aria-hidden='true' />
        {copied === 'message' ? 'Đã sao chép' : 'Sao chép lỗi'}
      </button>
      {orderCode && (
        <button
          type='button'
          className={buttonClass}
          aria-label={`Sao chép mã đơn ${orderCode}`}
          onClick={() => void copy(orderCode, 'order')}
        >
          <Icons.copy className='size-3' aria-hidden='true' />
          {copied === 'order' ? 'Đã sao chép mã đơn' : 'Sao chép mã đơn'}
        </button>
      )}
    </div>
  );
}
