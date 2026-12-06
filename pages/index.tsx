import { authClient } from '@lib/auth-client';
import { useCallback, useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Setting, Workspace, WorkspaceJoinRequest } from '@generated/prisma/client';
import { Loading } from '@components/Loading';
import { WorkspaceLogo } from '@components/workspaces/WorkspaceLogo';
import Image from 'next/image';
import { FaArrowRight, FaGoogle, FaKey, FaTabletAlt } from 'react-icons/fa';
import { DevicePairForm } from '@components/devices/DevicePairForm';
import { DeviceResumeCard } from '@components/devices/DeviceResumeCard';
import Link from 'next/link';
import { UserContext } from '@lib/context/UserContextProvider';
import { alertService } from '@lib/alertService';
import Head from 'next/head';
import packageInfo from '../package.json';
import { ThemeContext } from '@lib/context/ThemeContextProvider';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { formatDateTime } from '@lib/DateUtils';
import { useRouter } from 'next/router';
import { MdOutlineCancel } from 'react-icons/md';
import { DeleteConfirmationModal } from '@components/modals/DeleteConfirmationModal';
import ThemeChanger from '@components/ThemeChanger';
import LanguageChanger from '@components/LanguageChanger';
import { DemoStartButtons, useDemoConfig } from '@components/demo/DemoStartButtons';
import { NextPageWithPullToRefresh } from '../types/next';
import { createWorkspace, fetchWorkspacesSafe, type WorkspaceListItem } from '@lib/network/workspaces';
import { withdrawOwnJoinRequest } from '@lib/network/workspaceUsers';
import { alertApiV1Error } from '@lib/network/apiV1';
import { getUnseenEntries, type UserChangelogEntry } from '@lib/changelog/userChangelog';
import { getAnnouncedTours, TOURS } from '@lib/tours/registry';
import {
  Button,
  ButtonGroup,
  Card,
  CardActions,
  CardBody,
  CardTitle,
  Divider,
  FormControl,
  Input,
  Label,
  LabelText,
  Loading as UiLoading,
} from '@components/ui';

interface AuthProvider {
  id: string;
  name: string;
  type: 'social' | 'oidc';
}

const WorkspacesPage: NextPageWithPullToRefresh = () => {
  const themeContext = useContext(ThemeContext);
  const modalContext = useContext(ModalContext);

  const router = useRouter();
  const { code } = router.query;

  const [workspaces, setWorkspaces] = useState<WorkspaceListItem[]>([]);
  const [workspacesLoading, setWorkspacesLoading] = useState(false);
  const [workspacesFetched, setWorkspacesFetched] = useState(false);

  const [openWorkspaceJoinRequestLoading, setOpenWorkspaceJoinRequestLoading] = useState(false);
  const [openWorkspaceJoinRequest, setOpenWorkspaceJoinRequest] = useState<(WorkspaceJoinRequest & { workspace: Pick<Workspace, 'id' | 'name'> })[]>([]);
  const [joinRequestCanceling, setJoinRequestCanceling] = useState<Record<string, boolean>>({});

  const [newWorkspaceName, setNewWorkspaceName] = useState('');
  const [joinWorkspaceId, setJoinWorkspaceId] = useState('');

  const userContext = useContext(UserContext);
  const { t } = useTranslation(['auth', 'common', 'nav', 'tours', 'devices']);
  const { t: tTours } = useTranslation('tours');

  const [joiningWorkspace, setJoiningWorkspace] = useState(false);
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);

  const [changeLogFetch, setChangelogFetch] = useState(false);
  const [workspaceCreationConfig, setWorkspaceCreationConfig] = useState<{ disabled: boolean; message: string | null } | null>(null);
  const demoConfig = useDemoConfig();
  const [authProviders, setAuthProviders] = useState<AuthProvider[]>([]);
  const [showDevicePairing, setShowDevicePairing] = useState(false);

  const fetchWorkspaces = useCallback(() => {
    if (!userContext.user) return;
    fetchWorkspacesSafe(
      setWorkspaces,
      (loading) => {
        setWorkspacesLoading(loading);
        if (!loading) setWorkspacesFetched(true);
      },
      t('auth:error.loadWorkspaces'),
    );
  }, [userContext.user, t]);

  const fetchOpenWorkspaceJoinRequest = useCallback(() => {
    if (!userContext.user) return;
    setOpenWorkspaceJoinRequestLoading(true);
    fetch('/api/users/workspace-requests', { method: 'GET' })
      .then(async (response) => {
        const body = await response.json();
        if (response.ok) {
          setOpenWorkspaceJoinRequest(body.data);
        } else {
          console.error('WorkspacesOverview -> fetchOpenWorkspaceJoinRequest', response);
          alertService.error(body.error?.message ?? body.message ?? t('auth:error.loadJoinRequests'), response.status, response.statusText);
        }
      })
      .catch((error) => {
        console.error('WorkspacesOverview -> fetchOpenWorkspaceJoinRequest', error);
        alertService.error(t('auth:error.loadJoinRequests'));
      })
      .finally(() => setOpenWorkspaceJoinRequestLoading(false));
  }, [userContext.user, t]);

  const fetchWorkspaceCreationConfig = useCallback(() => {
    fetch('/api/config/workspace-creation', { method: 'GET' })
      .then(async (response) => {
        const body = await response.json();
        if (response.ok) {
          setWorkspaceCreationConfig(body.data);
        } else {
          console.error('WorkspacesOverview -> fetchWorkspaceCreationConfig', response);
          // Fallback: Wenn der Endpoint fehlschlägt, erlauben wir die Erstellung
          setWorkspaceCreationConfig({ disabled: false, message: null });
        }
      })
      .catch((error) => {
        console.error('WorkspacesOverview -> fetchWorkspaceCreationConfig', error);
        // Fallback: Wenn der Endpoint fehlschlägt, erlauben wir die Erstellung
        setWorkspaceCreationConfig({ disabled: false, message: null });
      });
  }, []);

  const fetchAuthProviders = useCallback(() => {
    fetch('/api/config/auth-providers', { method: 'GET' })
      .then(async (response) => {
        const body = await response.json();
        if (response.ok) {
          setAuthProviders(body.data);
        }
      })
      .catch((error) => {
        console.error('WorkspacesOverview -> fetchAuthProviders', error);
      });
  }, []);

  const createNewWorkspace = useCallback(() => {
    if (!userContext.user) return;
    setCreatingWorkspace(true);
    // Content language = UI language; the setup wizard can change it.
    createWorkspace({ name: newWorkspaceName, locale: userContext.uiLocale })
      .then(async (workspace) => {
        setNewWorkspaceName('');
        await router.push(`/workspaces/${workspace.id}/setup`);
      })
      .catch((error) => {
        console.error('WorkspacesOverview -> createNewWorkspace', error);
        alertApiV1Error(error, t('auth:error.createWorkspace'));
      })
      .finally(() => setCreatingWorkspace(false));
  }, [userContext.user, userContext.uiLocale, newWorkspaceName, router, t]);

  const joinWorkspace = useCallback(
    (code: string) => {
      if (!userContext.user) return;
      if (code.trim().length == 0) return;
      setJoiningWorkspace(true);
      fetch(
        `/api/v1/workspaces/join?` +
          new URLSearchParams({
            code: code,
          }),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
        },
      )
        .then(async (response) => {
          if (!response.ok) {
            try {
              if (response.body) {
                const body = await response.json();
                const errorCode = body?.error?.code;
                if (errorCode == 'JOIN_ALREADY_REQUESTED') {
                  alertService.info(t('auth:alert.alreadyRequested'));
                } else if (errorCode == 'ALREADY_IN_WORKSPACE') {
                  alertService.info(t('auth:alert.alreadyMember'));
                } else if (errorCode == 'RATE_LIMITED') {
                  alertService.error(body.error.message, response.status);
                } else {
                  alertService.error(t('auth:alert.invalidCode'));
                }
              } else {
                alertService.error(t('auth:alert.invalidCode'));
              }
            } catch (error) {
              console.error('WorkspacesOverview -> joinWorkspace', error);
              alertService.error(t('auth:error.joinWorkspace'));
            }
          } else {
            alertService.success(t('auth:joinRequestSent'));
          }
        })
        .then(async () => {
          setJoinWorkspaceId('');
          if (router.query.code) await router.replace('/');
        })
        .then(() => {
          fetchWorkspaces();
          fetchOpenWorkspaceJoinRequest();
        })
        .catch((error) => {
          console.error('WorkspacesOverview -> joinWorkspace', error);
          alertService.error(t('auth:error.join'));
        })
        .finally(() => setJoiningWorkspace(false));
    },
    [fetchOpenWorkspaceJoinRequest, fetchWorkspaces, router, userContext.user, t],
  );

  useEffect(() => {
    // Waits for the workspaces: tours for new features are started in the most recently opened one.
    if (!userContext.user || changeLogFetch || !workspacesFetched) return;

    const lastSeenVersion = userContext.user.settings?.find((s) => s.setting == Setting.lastSeenVersion)?.value;
    if (lastSeenVersion === packageInfo.version) return;

    setChangelogFetch(true);
    fetch('/user-changelog.json')
      .then((response) => {
        if (!response.ok) throw new Error('Failed to fetch changelog');
        return response.json();
      })
      .then((entries: UserChangelogEntry[]) => {
        // Releases without user facing changes (e.g. dependency updates) don't open the modal
        const [latestEntry, ...olderEntries] = getUnseenEntries(entries, packageInfo.version, lastSeenVersion);
        // Workspaces are sorted by last opened
        const tourWorkspace = workspaces[0];
        const announcedTours = tourWorkspace ? getAnnouncedTours(TOURS, packageInfo.version, lastSeenVersion) : [];
        if (latestEntry || announcedTours.length > 0) {
          modalContext.openModal(
            <div className={'flex flex-col gap-4'}>
              <div className={'w-full text-center text-2xl font-bold'}>{t('auth:newVersion', { version: packageInfo.version })}</div>
              {latestEntry && (
                <div className={'flex flex-col gap-2'}>
                  {latestEntry.version !== packageInfo.version && (
                    <div className={'text-sm font-semibold'}>{t('common:versionDate', { version: latestEntry.version, date: latestEntry.date })}</div>
                  )}
                  <ul className={'list-disc space-y-1 pl-5'}>
                    {latestEntry.highlights.map((highlight, i) => (
                      <li key={i}>{highlight}</li>
                    ))}
                  </ul>
                </div>
              )}
              {announcedTours.length > 0 && (
                <div className={'flex flex-col gap-2'}>
                  <div className={'text-sm font-semibold'}>{t('tours:changelog.toursTitle')}</div>
                  <ul className={'flex flex-col gap-2'}>
                    {announcedTours.map((tour) => (
                      <li key={tour.id} className={'flex items-center justify-between gap-3'}>
                        <div className={'flex min-w-0 flex-col'}>
                          <span className={'font-medium'}>{tTours(tour.title)}</span>
                          <span className={'text-sm text-base-content/60'}>{tTours(tour.description)}</span>
                        </div>
                        <Link href={`/workspaces/${tourWorkspace.id}?tour=${tour.id}`} onClick={() => modalContext.closeAllModals()}>
                          <Button variant="primary" size="sm">
                            {t('tours:changelog.startTour')}
                          </Button>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {olderEntries.length > 0 && (
                <details className={'mt-2'}>
                  <summary className={'cursor-pointer text-sm text-base-content/60'}>{t('auth:previousVersions')}</summary>
                  <div className={'mt-2 flex flex-col gap-3'}>
                    {olderEntries.map((entry) => (
                      <div key={entry.version} className={'flex flex-col gap-1'}>
                        <div className={'text-sm font-semibold'}>{t('common:versionDate', { version: entry.version, date: entry.date })}</div>
                        <ul className={'list-disc space-y-0.5 pl-5 text-sm'}>
                          {entry.highlights.map((h, i) => (
                            <li key={i}>{h}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </details>
              )}
              <div className={'w-full text-center text-sm italic'}>
                <Link href={'https://github.com/jo-gross/Cocktail-Manager/releases'} className={'link'} target={'_blank'}>
                  {t('auth:viewAllChanges')}
                </Link>
              </div>
            </div>,
          );
        }

        userContext.updateUserSetting(Setting.lastSeenVersion, packageInfo.version);
      })
      .catch((error) => {
        console.error('Failed to load user changelog', error);
      });
  }, [changeLogFetch, modalContext, userContext, userContext.user, workspaces, workspacesFetched, tTours]);

  useEffect(() => {
    if (!userContext.user) {
      setWorkspaces([]);
      setWorkspacesFetched(false);
      return;
    }
    fetchWorkspaces();
    fetchOpenWorkspaceJoinRequest();
  }, [userContext.user?.id, fetchWorkspaces, fetchOpenWorkspaceJoinRequest]);

  useEffect(() => {
    fetchWorkspaceCreationConfig();
    fetchAuthProviders();
  }, [fetchWorkspaceCreationConfig, fetchAuthProviders]);

  WorkspacesPage.pullToRefresh = () => {
    fetchWorkspaces();
    fetchOpenWorkspaceJoinRequest();
    fetchWorkspaceCreationConfig();
    fetchAuthProviders();
  };

  const handleSignIn = (providerId: string) => {
    // Custom OIDC is registered as a social provider. The 1.6 oauth2 client API is gone.
    void authClient.signIn.social({ provider: providerId as 'google' });
  };

  useEffect(() => {
    if (code) {
      modalContext.openModal(
        <div className={'flex flex-col gap-2'}>
          <div className={'text-2xl font-bold'}>{t('auth:joinWithCode')}</div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              joinWorkspace(code as string);
              modalContext.closeAllModals();
            }}
          >
            <FormControl>
              <Label>
                <LabelText>{t('auth:joinCode')}</LabelText>
              </Label>
              <ButtonGroup className="w-full">
                <Input
                  joinItem
                  className="w-full"
                  placeholder={t('auth:joinCode')}
                  value={code as string}
                  onChange={(event) => setJoinWorkspaceId(event.target.value)}
                />
                <Button
                  variant="outline"
                  joinItem
                  className="w-fit min-w-12"
                  disabled={(code as string).trim().length == 0 || joiningWorkspace}
                  type={'submit'}
                >
                  {joiningWorkspace ? <UiLoading size="sm" /> : <FaArrowRight />}
                </Button>
              </ButtonGroup>
            </FormControl>
          </form>
        </div>,
      );
    }
  }, []);

  const logoClassName = themeContext.theme == 'light' ? 'invert' : themeContext.theme == 'auto' ? 'invert dark:invert-0' : '';

  const versionLine = (
    <div className="text-center text-sm text-base-content/70">
      <Link href={'https://github.com/jo-gross/Cocktail-Manager/'} target={'_blank'} className={'link'}>
        {t('common:versionLine', {
          version: packageInfo.version,
          env: process.env.DEPLOYMENT == 'development' ? t('common:devEnvSuffix') : '',
        })}
      </Link>
      {' - '}
      {t('common:byAuthor')}{' '}
      <Link className={'link'} target={'_blank'} href={'https://github.com/jo-gross'}>
        {t('common:authorName')}
      </Link>
    </div>
  );

  return (
    <>
      <Head>
        <title>{t('common:appName')}</title>
      </Head>
      <div className="relative">
        <div className="absolute top-4 right-4 z-10 flex items-center gap-2">
          <LanguageChanger size="sm" />
          <ThemeChanger size="sm" />
        </div>
        {!userContext.user ? (
          <div className="flex min-h-dvh flex-col items-center justify-center p-4">
            <Card variant="elevated" className="w-full max-w-md">
              <CardBody className="flex flex-col items-center gap-4">
                <Image
                  src={'/images/The Cocktail Manager Logo.png'}
                  alt="The Cocktail Manager"
                  className={logoClassName}
                  height={180}
                  width={211}
                  loading="eager"
                />
                <h1 className="text-center text-3xl font-bold">{t('common:appName')}</h1>
                {versionLine}
                {/* A paired device left with "Gerätemodus verlassen": continue it without a code. */}
                <DeviceResumeCard />
                <Divider className="w-full">{t('auth:login')}</Divider>
                {demoConfig == null ? (
                  <UiLoading size="sm" />
                ) : demoConfig.enabled ? (
                  <DemoStartButtons ttlHours={demoConfig.ttlHours} />
                ) : authProviders.length > 0 ? (
                  <div className="flex w-full flex-col gap-2">
                    {authProviders.map((provider) => (
                      <Button key={provider.id} variant="outline" className="w-full gap-2" onClick={() => handleSignIn(provider.id)}>
                        {provider.id === 'google' ? <FaGoogle /> : <FaKey />}
                        {provider.name}
                      </Button>
                    ))}
                  </div>
                ) : (
                  <span className="text-sm text-base-content/60">{t('auth:noAuthConfigured')}</span>
                )}
                {userContext.device ? (
                  // Device mode, "Persönlich anmelden": the person signs in on top of the paired device.
                  <div className="flex w-full flex-col gap-2 text-center">
                    <p className="text-sm text-base-content/70">{t('devices:mode.signInHint', { name: userContext.device.device.name })}</p>
                    <Link href={`/workspaces/${userContext.device.workspace.id}`} className="link text-sm">
                      {t('devices:mode.backToBar')}
                    </Link>
                  </div>
                ) : (
                  <>
                    <Divider className="w-full">{t('devices:mode.label')}</Divider>
                    {showDevicePairing ? (
                      <DevicePairForm autoFocus />
                    ) : (
                      <Button variant="outline" className="min-h-12 w-full gap-2" onClick={() => setShowDevicePairing(true)}>
                        <FaTabletAlt />
                        {t('devices:pair.title')}
                      </Button>
                    )}
                  </>
                )}
              </CardBody>
            </Card>
          </div>
        ) : (
          <div className={'grid grid-cols-1 md:grid-cols-3'}>
            <div className={'col-span-3 items-center'}>
              <div className={'flex flex-col items-center justify-center space-y-2 pt-4'}>
                <Image
                  src={'/images/The Cocktail Manager Logo.png'}
                  alt="The Cocktail Manager"
                  className={logoClassName}
                  height={211}
                  width={247}
                  loading="eager"
                />
                <h1 className={'text-center text-4xl font-bold'}>{t('common:appName')}</h1>
                {versionLine}
                <div className={'flex items-center space-x-2'}>
                  <span>{t('auth:hi', { name: userContext.user.name })}</span>
                  <Button variant="outline" size="sm" onClick={() => authClient.signOut()}>
                    {t('auth:logout')}
                  </Button>
                </div>
              </div>
            </div>
            <div className={'col-span-3 grid grid-cols-1 gap-2 p-4 md:gap-4 md:p-12 lg:grid-cols-4'}>
              <Divider className="col-span-full">{t('nav:myWorkspaces')}</Divider>
              {userContext.user && (workspacesLoading || !workspacesFetched) ? (
                <div className={'col-span-full'}>
                  <Loading />
                </div>
              ) : workspaces.length == 0 ? (
                <div className={'col-span-full text-center'}>{t('auth:noWorkspaces')}</div>
              ) : (
                workspaces.map((workspace) => (
                  <Card key={`workspace-${workspace.id}`} className="h-full min-h-40">
                    <CardBody>
                      <WorkspaceLogo image={workspace.image} name={workspace.name} className="h-24 w-full" />
                      <div className={'text-center text-3xl font-bold'}>{workspace.name}</div>
                      <div className={'h-full'}></div>
                      <CardActions className="justify-center">
                        <Link href={'/workspaces/' + workspace.id} replace={true}>
                          <Button variant="outline" className="border-primary text-primary hover:bg-primary/10">
                            {t('auth:open')}
                          </Button>
                        </Link>
                      </CardActions>
                    </CardBody>
                  </Card>
                ))
              )}

              {(openWorkspaceJoinRequest.length > 0 || openWorkspaceJoinRequestLoading) && (
                <>
                  <Divider className="col-span-full">{t('auth:joinRequests')}</Divider>
                  {openWorkspaceJoinRequestLoading ? (
                    <div className={'col-span-full'}>
                      <Loading />
                    </div>
                  ) : (
                    openWorkspaceJoinRequest.map((workspaceJoinRequest) => (
                      <Card key={`join-request-${workspaceJoinRequest.workspace.id}`}>
                        <CardBody>
                          <div className={'text-center text-3xl font-bold'}>
                            <span className={'italic'}>{t('auth:requestedAt')} </span>
                            {workspaceJoinRequest.workspace.name}
                          </div>
                          <div className={'text-center font-thin'}>
                            {t('auth:joinRequestDate')} {formatDateTime(new Date(workspaceJoinRequest.date))}
                          </div>
                          <div className={'h-full'}></div>
                          <CardActions className="justify-center">
                            <Button type="button" variant="outline" className="border-primary text-primary hover:bg-primary/10" disabled>
                              {t('auth:waitingAcceptance')}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              shape="square"
                              className="border-error text-error hover:bg-error/10"
                              onClick={() =>
                                modalContext.openModal(
                                  <DeleteConfirmationModal
                                    onApprove={async () => {
                                      setJoinRequestCanceling({ ...joinRequestCanceling, [workspaceJoinRequest.workspaceId]: true });
                                      withdrawOwnJoinRequest(workspaceJoinRequest.workspaceId)
                                        .then(() => {
                                          alertService.success(t('auth:joinRequestCancelled'));
                                          fetchOpenWorkspaceJoinRequest();
                                        })
                                        .catch((error) => {
                                          console.error('WorkspacesOverview -> openWorkspaceJoinRequest -> cancel', error);
                                          alertApiV1Error(error, t('auth:error.cancelJoinRequest'));
                                        })
                                        .finally(() => {
                                          setJoinRequestCanceling({ ...joinRequestCanceling, [workspaceJoinRequest.workspaceId]: false });
                                        });
                                    }}
                                    spelling={'ABORT'}
                                    entityName={`den Beitritt zu '${workspaceJoinRequest.workspace.name}'`}
                                  />,
                                )
                              }
                              disabled={joinRequestCanceling[workspaceJoinRequest.workspaceId]}
                            >
                              <MdOutlineCancel />
                            </Button>
                          </CardActions>
                        </CardBody>
                      </Card>
                    ))
                  )}
                </>
              )}
              {workspaceCreationConfig && (!workspaceCreationConfig.disabled || workspaceCreationConfig.message) ? (
                <>
                  <Divider className="col-span-full">{t('auth:addWorkspace')}</Divider>
                  {workspaceCreationConfig.disabled && workspaceCreationConfig.message ? (
                    <Card>
                      <CardBody className="flex h-full flex-col items-center justify-center space-y-2">
                        <CardTitle>{t('auth:createWorkspace')}</CardTitle>
                        <div
                          className={'text-center'}
                          dangerouslySetInnerHTML={{
                            __html: workspaceCreationConfig.message.replaceAll('<a', '<a class="link"'),
                          }}
                        />
                      </CardBody>
                    </Card>
                  ) : (
                    <Card>
                      <CardBody className="flex h-full flex-col items-center justify-center space-y-2">
                        <CardTitle>{t('auth:createWorkspace')}</CardTitle>
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            createNewWorkspace();
                          }}
                        >
                          <FormControl>
                            <Label>
                              <LabelText>{t('auth:workspaceName')}</LabelText>
                            </Label>
                            <ButtonGroup className="w-full">
                              <Input
                                joinItem
                                className="w-full"
                                placeholder={t('auth:workspaceNamePlaceholder')}
                                value={newWorkspaceName}
                                onChange={(event) => setNewWorkspaceName(event.target.value)}
                              />
                              <Button
                                variant="outline"
                                joinItem
                                className="w-fit min-w-12"
                                disabled={newWorkspaceName.trim().length == 0 || creatingWorkspace}
                                type={'submit'}
                              >
                                {creatingWorkspace ? <UiLoading size="sm" /> : <FaArrowRight />}
                              </Button>
                            </ButtonGroup>
                          </FormControl>
                        </form>
                      </CardBody>
                    </Card>
                  )}
                </>
              ) : null}
              <Card>
                <CardBody className="flex flex-col items-center justify-center gap-2">
                  <CardTitle>{t('auth:joinWorkspace')}</CardTitle>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      joinWorkspace(joinWorkspaceId);
                    }}
                  >
                    <FormControl>
                      <Label>
                        <LabelText>{t('auth:joinCode')}</LabelText>
                      </Label>
                      <ButtonGroup className="w-full">
                        <Input
                          joinItem
                          className="w-full"
                          placeholder={t('auth:joinCode')}
                          value={joinWorkspaceId}
                          onChange={(event) => setJoinWorkspaceId(event.target.value)}
                        />
                        <Button
                          variant="outline"
                          joinItem
                          className="w-fit min-w-12"
                          disabled={joinWorkspaceId.trim().length == 0 || joiningWorkspace}
                          type={'submit'}
                        >
                          {joiningWorkspace ? <UiLoading size="sm" /> : <FaArrowRight />}
                        </Button>
                      </ButtonGroup>
                    </FormControl>
                  </form>
                </CardBody>
              </Card>
            </div>
          </div>
        )}
      </div>
    </>
  );
};

export default WorkspacesPage;
