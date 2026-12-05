import { AlertTriangle, CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { usePrinter } from '@/contexts/PrinterContext';
import { Badge } from '@/components/ui/badge';

export function PrinterStatus() {
  const { status, connectedPrinter, lastError } = usePrinter();

  if (status === 'connected' && connectedPrinter) {
    return (
      <Badge variant="default" className="gap-1.5 bg-emerald-600 text-white hover:bg-emerald-600">
        <CheckCircle2 className="h-3.5 w-3.5" />
        Connected · {connectedPrinter.name}
      </Badge>
    );
  }

  if (status === 'connecting' || status === 'reconnecting') {
    return (
      <Badge variant="warning" className="gap-1.5">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        {status === 'reconnecting' ? 'Reconnecting…' : 'Connecting…'}
      </Badge>
    );
  }

  if (status === 'error' || lastError) {
    return (
      <Badge variant="destructive" className="gap-1.5">
        <AlertTriangle className="h-3.5 w-3.5" />
        Connection Failed
      </Badge>
    );
  }

  return (
    <Badge variant="default" className="gap-1.5 text-[var(--color-muted-foreground)]">
      <XCircle className="h-3.5 w-3.5" />
      Not Connected
    </Badge>
  );
}
