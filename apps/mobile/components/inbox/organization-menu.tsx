import { useLingui } from "@lingui/react/macro";
import type { OrganizationList } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { Alert } from "react-native";
import {
  activeOrganization,
  guestSpaceForAction,
  organizationActions,
  organizationForAction,
  switchGuestSpace,
  switchOrganization,
} from "../../lib/spaces/organizations";
import { RowMenu } from "../ui/row-menu";

/** Switches to the organization row picked from a menu. */
export function useOrganizationMenuAction(list: OrganizationList | undefined) {
  const { t } = useLingui();
  return (action: string) => {
    if (!list) return;
    const organization = organizationForAction(list, action);
    const guestSpace = guestSpaceForAction(list, action);
    const pending = organization
      ? switchOrganization(organization, list.organizations)
      : guestSpace && switchGuestSpace(guestSpace, list.organizations);
    void pending?.then((switched) => {
      if (!switched) Alert.alert(t`Could not switch spaces`, t`Try again.`);
    });
  };
}

const NEW_ORGANIZATION = "new-organization";
const ORGANIZATION_SETTINGS = "organization-settings";

/**
 * Wraps the account's organization row: a menu that switches organization, starts a new one,
 * or opens the active one's settings.
 */
export function OrganizationRowMenu({
  list,
  onCreate,
  onSettings,
  children,
}: {
  list: OrganizationList;
  onCreate: () => void;
  onSettings: () => void;
  children: ReactNode;
}) {
  const { t } = useLingui();
  const onSwitch = useOrganizationMenuAction(list);
  const active = activeOrganization(list);
  return (
    <RowMenu
      actions={[
        {
          id: "organizations",
          title: "",
          displayInline: true,
          subactions: organizationActions(list),
        },
        { id: NEW_ORGANIZATION, title: t`New organization`, image: "plus" },
        ...(active
          ? [
              {
                id: ORGANIZATION_SETTINGS,
                title: t`Organization settings`,
                image: "gearshape" as const,
              },
            ]
          : []),
      ]}
      onAction={(action) => {
        if (action === NEW_ORGANIZATION) onCreate();
        else if (action === ORGANIZATION_SETTINGS) onSettings();
        else onSwitch(action);
      }}
    >
      {children}
    </RowMenu>
  );
}
