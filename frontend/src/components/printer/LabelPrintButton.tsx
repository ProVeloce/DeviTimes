import { useState } from 'react';
import { Loader2, Tag } from 'lucide-react';
import { usePrinter } from '@/contexts/PrinterContext';
import type { LabelData } from '@/types/printer.types';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';

interface Props {
  data: LabelData;
  label?: string;
  variant?: 'default' | 'accent' | 'outline' | 'ghost';
  className?: string;
}

export function LabelPrintButton({
  data,
  label = 'Print Label',
  variant = 'outline',
  className,
}: Props) {
  const { isConnected, printLabel } = usePrinter();
  const [printing, setPrinting] = useState(false);

  const handleClick = async () => {
    setPrinting(true);
    try {
      await printLabel(data);
      toast('Label printed', `Sent ${data.sku} label to thermal printer`);
    } catch (err) {
      toast(
        'Label print failed',
        err instanceof Error ? err.message : 'Connect a label printer first.',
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
      {printing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Tag className="h-4 w-4" />}
      {printing ? 'Printing…' : label}
    </Button>
  );
}
