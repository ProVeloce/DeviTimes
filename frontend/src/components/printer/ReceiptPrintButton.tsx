import { useState } from 'react';
import { Loader2, Printer } from 'lucide-react';
import { usePrinter } from '@/contexts/PrinterContext';
import type { ReceiptData } from '@/types/printer.types';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';

interface Props {
  data: ReceiptData;
  label?: string;
  variant?: 'default' | 'accent' | 'outline' | 'ghost';
  className?: string;
}

export function ReceiptPrintButton({
  data,
  label = 'Print Receipt',
  variant = 'accent',
  className,
}: Props) {
  const { isConnected, printReceipt } = usePrinter();
  const [printing, setPrinting] = useState(false);

  const handleClick = async () => {
    setPrinting(true);
    try {
      await printReceipt(data);
      toast('Receipt printed', `Invoice ${data.invoiceNumber} sent to printer`);
    } catch (err) {
      toast(
        'Print failed',
        err instanceof Error ? err.message : 'Connect a thermal printer first.',
        'error'
      );
    } finally {
      setPrinting(false);
    }
  };

  return (
    <Button
      type="button"
      variant={variant}
      className={className}
      disabled={!isConnected || printing}
      onClick={() => void handleClick()}
    >
      {printing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
      {printing ? 'Printing…' : label}
    </Button>
  );
}
