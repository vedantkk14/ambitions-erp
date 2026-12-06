import { MasterTypesPage } from "./MasterTypesPage";
import type { MasterType } from "../types/material-type";
import type { Dispatch, SetStateAction } from "react";
export function ItemTypesPage(props: {
  records: MasterType[];
  onChange: Dispatch<SetStateAction<MasterType[]>>;
  onDirtyChange: (value: boolean) => void;
}) {
  return <MasterTypesPage kind="item" {...props} />;
}
