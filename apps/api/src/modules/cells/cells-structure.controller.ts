import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PermissionsGuard } from '../access/permissions.guard';
import { RequirePermission } from '../access/require-permission.decorator';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../auth/current-user.decorator';
import { PrivateFileUploadInterceptor } from '../storage/private-file-upload.interceptor';
import { CellsScopeService } from './cells-scope.service';
import { CellsStructureService } from './cells-structure.service';
import {
  CreateLessonDto,
  CreateNodeDto,
  CreateNodeTypeDto,
  UpdateLessonDto,
  UpdateNodeDto,
  UpdateNodeTypeDto,
} from './dto/cells.dto';

const EDIT = () => RequirePermission(PermissionModule.CELLS, PermissionLevel.EDIT);
const actorOf = (u: AuthUser) => ({ id: u.userId });

/**
 * Estrutura (tipos de nível e árvore), lições e opções dos seletores.
 * Declarado antes de `CellsController`: `options`, `nodes` etc. nunca caem em `:id`.
 */
@Controller('admin/tenants/me/cells')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@RequirePermission(PermissionModule.CELLS, PermissionLevel.VIEW)
export class CellsStructureController {
  constructor(
    private readonly structure: CellsStructureService,
    private readonly scope: CellsScopeService,
  ) {}

  private async manager(user: AuthUser) {
    this.scope.assertManager(await this.scope.of(user));
  }

  @Get('options')
  options(@CurrentUser() user: AuthUser) {
    return this.structure.options(user.tenantId);
  }

  // ----- tipos de nível -----

  @Get('node-types')
  nodeTypes(@CurrentUser() user: AuthUser) {
    return this.structure.listNodeTypes(user.tenantId);
  }

  @Post('node-types')
  @EDIT()
  async createNodeType(@CurrentUser() user: AuthUser, @Body() dto: CreateNodeTypeDto) {
    await this.manager(user);
    return this.structure.createNodeType(user.tenantId, actorOf(user), dto);
  }

  @Patch('node-types/:id')
  @EDIT()
  async updateNodeType(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateNodeTypeDto) {
    await this.manager(user);
    return this.structure.updateNodeType(user.tenantId, actorOf(user), id, dto);
  }

  @Delete('node-types/:id')
  @EDIT()
  async deleteNodeType(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.manager(user);
    return this.structure.deleteNodeType(user.tenantId, actorOf(user), id);
  }

  // ----- árvore -----

  @Get('nodes')
  nodes(@CurrentUser() user: AuthUser) {
    return this.structure.listNodes(user.tenantId);
  }

  @Post('nodes')
  @EDIT()
  async createNode(@CurrentUser() user: AuthUser, @Body() dto: CreateNodeDto) {
    await this.manager(user);
    return this.structure.createNode(user.tenantId, actorOf(user), dto);
  }

  @Patch('nodes/:id')
  @EDIT()
  async updateNode(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateNodeDto) {
    await this.manager(user);
    return this.structure.updateNode(user.tenantId, actorOf(user), id, dto);
  }

  @Delete('nodes/:id')
  @EDIT()
  async deleteNode(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.manager(user);
    return this.structure.deleteNode(user.tenantId, actorOf(user), id);
  }

  // ----- lições -----

  @Get('lessons')
  async lessons(@CurrentUser() user: AuthUser) {
    const sc = await this.scope.of(user);
    return this.structure.listLessons(user.tenantId, !sc.all);
  }

  @Post('lessons')
  @EDIT()
  async createLesson(@CurrentUser() user: AuthUser, @Body() dto: CreateLessonDto) {
    await this.manager(user);
    return this.structure.createLesson(user.tenantId, actorOf(user), dto);
  }

  @Patch('lessons/:id')
  @EDIT()
  async updateLesson(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateLessonDto) {
    await this.manager(user);
    return this.structure.updateLesson(user.tenantId, actorOf(user), id, dto);
  }

  @Delete('lessons/:id')
  @EDIT()
  async deleteLesson(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.manager(user);
    return this.structure.deleteLesson(user.tenantId, actorOf(user), id);
  }

  @Post('lessons/:id/file')
  @EDIT()
  @UseInterceptors(PrivateFileUploadInterceptor)
  async setLessonFile(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file?: { buffer: Buffer; originalname?: string },
  ) {
    await this.manager(user);
    return this.structure.setLessonFile(user.tenantId, actorOf(user), id, file?.buffer, file?.originalname);
  }

  @Delete('lessons/:id/file')
  @EDIT()
  async removeLessonFile(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.manager(user);
    return this.structure.removeLessonFile(user.tenantId, actorOf(user), id);
  }
}
