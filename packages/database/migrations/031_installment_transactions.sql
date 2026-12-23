-- Taksitli kart harcaması artık her taksit için ayrı bir GİDER kaydı olarak
-- işlenir (ait olduğu ekstre döneminin tarihiyle, hepsi baştan POSTED).
-- Böylece kartın limiti ve borcu baştan doğru düşer, ekstre taksiti ait olduğu
-- dönemde kendiliğinden gösterir ve gider raporlara ay ay yansır. Bu üç kolon,
-- aynı alışverişin taksitlerini birbirine bağlar: iptal/silme "tüm taksitler"
-- seçeneğini ve düzeltmenin taksit bağını korumasını mümkün kılar.
--
-- Eski taksit planları (scheduled_transactions.origin_transaction_id) olduğu gibi
-- kalır; bu migration onlara dokunmaz.
ALTER TABLE transactions
  ADD COLUMN installment_group_id UUID,
  ADD COLUMN installment_no SMALLINT,
  ADD COLUMN installment_count SMALLINT,
  ADD CONSTRAINT transactions_installment_shape CHECK (
    (installment_group_id IS NULL AND installment_no IS NULL AND installment_count IS NULL)
    OR (
      installment_group_id IS NOT NULL
      AND installment_count BETWEEN 2 AND 36
      AND installment_no BETWEEN 1 AND installment_count
    )
  );

CREATE INDEX transactions_installment_group_idx
  ON transactions(installment_group_id)
  WHERE installment_group_id IS NOT NULL;
