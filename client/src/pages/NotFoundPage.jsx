import { Link } from 'react-router-dom';
import { FolderOpen } from 'lucide-react';
import { EmptyState } from '../components/ui/Feedback';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

export function NotFoundPage() {
  useDocumentTitle('Page not found');
  return (
    <EmptyState
      icon={FolderOpen}
      title="This page doesn't exist"
      action={
        <Link to="/" className="inline-flex h-10 items-center rounded-lg bg-spruce px-4 font-medium text-white hover:bg-spruce-strong dark:text-paper">
          Go to dashboard
        </Link>
      }
    >
      The link may be out of date, or the item may have been deleted.
    </EmptyState>
  );
}
