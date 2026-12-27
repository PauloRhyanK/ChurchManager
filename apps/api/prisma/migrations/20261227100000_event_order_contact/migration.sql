-- Contato informado no próprio pedido: os bilhetes vão para ele, sem depender do cadastro do pagador.
ALTER TABLE "event_orders" ADD COLUMN "contact_name" VARCHAR(255),
ADD COLUMN "contact_email" VARCHAR(255),
ADD COLUMN "contact_phone" VARCHAR(20);
