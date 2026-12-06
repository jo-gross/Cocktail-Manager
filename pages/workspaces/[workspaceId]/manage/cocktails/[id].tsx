import { CocktailRecipeForm, CocktailRecipeFormValues } from '@components/cocktails/CocktailRecipeForm';
import { ManageEntityLayout } from '@components/layout/ManageEntityLayout';
import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import { useTranslation } from 'react-i18next';
import { Loading } from '@components/Loading';
import { alertService } from '@lib/alertService';
import { withPagePermission } from '@middleware/ui/withPagePermission';
import { Role } from '@generated/prisma/client';
import { FormikProps } from 'formik';
import type { CocktailDto } from '@lib/schemas/cocktails';
import { PageCenter } from '@components/layout/PageCenter';
import { UserContext } from '@lib/context/UserContextProvider';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { NotSavedArchiveConfirmation } from '@components/modals/NotSavedArchiveConfirmation';
import { loadCocktailDetail } from '@lib/network/cocktails';
import { useEntityEditor } from '@lib/forms/useEntityEditor';
import { FaArchive, FaBoxOpen, FaFileDownload, FaHistory } from 'react-icons/fa';
import CocktailExportOptionsModal, { CocktailExportOptions } from '@components/modals/CocktailExportOptionsModal';
import { AuditLogHistoryModal } from '@components/modals/AuditLogHistoryModal';
import { Badge, Button, Loading as UiLoading } from '@components/ui';
import { FormSection } from '@components/forms/FormSection';
import { useUnsavedChangesContext } from '@lib/forms/useUnsavedChanges';
import { reportPlanErrorResponse } from '@lib/entitlements/planEvents';

function EditCocktailRecipe() {
  const { t, i18n } = useTranslation(['manage', 'common', 'cocktail', 'errors', 'nav']);
  const { entity: cocktailRecipe, loading, workspaceId } = useEntityEditor<CocktailDto>(loadCocktailDetail);

  const userContext = useContext(UserContext);
  const modalContext = useContext(ModalContext);

  const [exportingPdf, setExportingPdf] = useState(false);
  const [chromiumAvailable, setChromiumAvailable] = useState(false);

  const formRef = useRef<FormikProps<CocktailRecipeFormValues>>(null);

  const handleExportPdf = useCallback(() => {
    if (!workspaceId || !cocktailRecipe) return;
    modalContext.openModal(
      <CocktailExportOptionsModal
        onExport={async (options: CocktailExportOptions) => {
          setExportingPdf(true);
          try {
            alertService.info(t('cocktail:exportRunningMinutes'));
            const response = await fetch(`/api/v1/workspaces/${workspaceId}/cocktails/export/pdf`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                cocktailIds: [cocktailRecipe.id],
                exportImage: options.exportImage,
                exportDescription: options.exportDescription,
                exportNotes: options.exportNotes,
                exportHistory: options.exportHistory,
                newPagePerCocktail: options.newPagePerCocktail,
                showHeader: options.showHeader,
                showFooter: options.showFooter,
                locale: i18n.language,
              }),
            });

            if (!response.ok) {
              const error = await response.json().catch(() => ({ message: t('errors:export') }));
              alertService.error(error.message ?? t('cocktail:error.exportPdf'), response.status, response.statusText);
              return;
            }

            const blob = await response.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `cocktail-${cocktailRecipe.name.replace(/[^a-z0-9]/gi, '_').toLowerCase()}-${Date.now()}.pdf`;
            document.body.appendChild(a);
            a.click();
            window.URL.revokeObjectURL(url);
            document.body.removeChild(a);
            alertService.success(t('cocktail:pdfExported'));
          } catch (error) {
            console.error('PDF export error:', error);
            alertService.error(t('cocktail:error.exportPdf'));
          } finally {
            setExportingPdf(false);
          }
        }}
      />,
    );
  }, [workspaceId, cocktailRecipe, modalContext, t]);

  useEffect(() => {
    fetch('/api/chromium-status')
      .then((res) => res.json())
      .then((data) => {
        setChromiumAvailable(data.available || false);
      })
      .catch((error) => {
        console.error('Error checking Chromium status:', error);
        setChromiumAvailable(false);
      });
  }, []);

  return loading ? (
    <PageCenter>
      <Loading />
    </PageCenter>
  ) : (
    <ManageEntityLayout
      backLink={`/workspaces/${workspaceId}/manage/cocktails`}
      title={cocktailRecipe?.name ?? t('cocktail:formTitle')}
      subtitle={
        cocktailRecipe ? (
          <span className="inline-flex items-center gap-2">
            {t('nav:cocktails')}
            {cocktailRecipe.isArchived && <Badge variant="warning">{t('common:archived')}</Badge>}
          </span>
        ) : undefined
      }
      formRef={formRef}
      showUnsavedHint={false}
    >
      <CocktailRecipeForm
        cocktailRecipe={cocktailRecipe}
        formRef={formRef}
        additionalSections={
          cocktailRecipe != undefined && userContext.isUserPermitted(Role.MANAGER) ? (
            <FormSection title={t('common:form.moreActions')}>
              <div className="flex flex-wrap gap-2">
                {chromiumAvailable && !userContext.device && (
                  <Button type="button" variant="outline" onClick={handleExportPdf} disabled={exportingPdf}>
                    {exportingPdf ? <UiLoading size="sm" /> : <FaFileDownload aria-hidden />}
                    {t('manage:exportPdf')}
                  </Button>
                )}
                {userContext.device ? null : (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      modalContext.openModal(
                        <AuditLogHistoryModal entityType={'CocktailRecipe'} entityId={cocktailRecipe.id} entityName={cocktailRecipe.name} />,
                      )
                    }
                  >
                    <FaHistory aria-hidden />
                    {t('manage:history')}
                  </Button>
                )}
                <CocktailArchiveButton cocktailRecipe={cocktailRecipe} workspaceId={workspaceId!} />
              </div>
            </FormSection>
          ) : undefined
        }
      />
    </ManageEntityLayout>
  );
}

/** Rendered inside ManageEntityLayout so it can read the page's unsaved-changes state. */
function CocktailArchiveButton({ cocktailRecipe, workspaceId }: { cocktailRecipe: CocktailDto; workspaceId: string }) {
  const router = useRouter();
  const { t } = useTranslation(['cocktail']);
  const modalContext = useContext(ModalContext);
  const unsavedChanges = useUnsavedChangesContext();

  const archiveFunction = async () => {
    const response = await fetch(`/api/v1/workspaces/${workspaceId}/cocktails/${cocktailRecipe.id}/${cocktailRecipe.isArchived ? 'unarchive' : 'archive'}`, {
      method: 'PUT',
    });

    const body = await response.json();
    if (response.ok) {
      // The user already confirmed discarding unsaved changes.
      unsavedChanges
        .completeSave(() => router.replace(`/workspaces/${workspaceId}/manage/cocktails`))
        .then(() => alertService.success(cocktailRecipe.isArchived ? t('cocktail:unarchivedSuccess') : t('cocktail:archivedSuccess')));
    } else {
      reportPlanErrorResponse(response.status, body);
      console.error('CocktailId -> (un)archive', response);
      alertService.error(
        body.error?.message ?? body.message ?? (cocktailRecipe.isArchived ? t('cocktail:unarchiveError') : t('cocktail:archiveError')),
        response.status,
        response.statusText,
      );
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      onClick={async () => {
        if (unsavedChanges.dirty) {
          modalContext.openModal(<NotSavedArchiveConfirmation archive={!cocktailRecipe.isArchived} onArchive={archiveFunction} />);
        } else {
          await archiveFunction();
        }
      }}
    >
      {cocktailRecipe.isArchived ? <FaBoxOpen aria-hidden /> : <FaArchive aria-hidden />}
      {cocktailRecipe.isArchived ? t('cocktail:unarchiveCocktail') : t('cocktail:archiveCocktail')}
    </Button>
  );
}

export default withPagePermission([Role.MANAGER], EditCocktailRecipe, '/workspaces/[workspaceId]/manage');
