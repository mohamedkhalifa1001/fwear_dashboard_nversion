"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ChevronDownIcon,
  CopyIcon,
  TrashIcon,
  SquarePen,
  SquarePlus,
} from "lucide-react";
import { toast } from "sonner";

import UpdateCategory from "./UpdateCategory";
import DeleteCategory from "./DeleteCategory";
import InsertProduct from "./InsertProduct";

export default function CategoryButtons({ category }) {
  const [isUpdateOpen, setIsUpdateOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [isAddProductOpen, setIsAddProductOpen] = useState(false);

  const handleCopy = async () => {
    if (category?.name) {
      await navigator.clipboard.writeText(category.name);
      toast.success("تم نسخ اسم القسم");
    }
  };

  return (
    <div className="flex items-center gap-2 my-3">
      <ButtonGroup>
        <Button variant="outline" size="sm">
          {category?.name || "إدارة القسم"}
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="px-2">
              <ChevronDownIcon className="w-4 h-4" />
            </Button>
          </DropdownMenuTrigger>

          <DropdownMenuContent align="start" className="w-48">
            <DropdownMenuGroup>
              <UpdateCategory
                category={category}
                open={isUpdateOpen}
                setOpen={setIsUpdateOpen}
              >
                <DropdownMenuItem onSelect={(e) => e.preventDefault()}>
                  <SquarePen className="w-4 h-4 mr-2" /> تعديل القسم
                </DropdownMenuItem>
              </UpdateCategory>

              <DropdownMenuItem onClick={handleCopy}>
                <CopyIcon className="w-4 h-4 mr-2" /> نسخ اسم القسم
              </DropdownMenuItem>

              <InsertProduct
                categoryId={category?.id}
                open={isAddProductOpen}
                setOpen={setIsAddProductOpen}
              >
                <DropdownMenuItem onSelect={(e) => e.preventDefault()}>
                  <SquarePlus className="w-4 h-4 mr-2" /> إضافة منتج في هذا القسم
                </DropdownMenuItem>
              </InsertProduct>
            </DropdownMenuGroup>

            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DeleteCategory
                category={category}
                open={isDeleteOpen}
                setOpen={setIsDeleteOpen}
              >
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={(e) => e.preventDefault()}
                >
                  <TrashIcon className="w-4 h-4 mr-2" /> حذف القسم
                </DropdownMenuItem>
              </DeleteCategory>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </ButtonGroup>
    </div>
  );
}
