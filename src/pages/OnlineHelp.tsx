import { useI18n } from '@/lib/i18n';
import { PageHeader } from '@/components/layout/AppShell';
import { HelpBody } from '@/pages/Help';

export default function OnlineHelp() {
  const { t } = useI18n();
  return <><PageHeader title={t('help.title')} back /><HelpBody /></>;
}
